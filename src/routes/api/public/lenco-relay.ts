import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";

/**
 * Lenco relay for tickets.wesuplus.com.
 * POST /api/public/lenco-relay
 *
 * The tickets deployment's Lenco key is rejected by Lenco with code 09
 * ("No IP Address has been whitelisted") on every mobile-money collection,
 * while this app's key works. Until Lenco whitelists an IP for the tickets
 * key (or the keys are unified), tickets routes collection initiation and
 * status lookups through here so prompts actually reach buyers' phones.
 *
 * Auth: bearer token matching tkt_private_settings.lenco_relay_secret
 * (service-role only table, shared Supabase project).
 *
 * Abuse guard: mobile-money initiation only proceeds for a reference that
 * is an existing pending ticket_order payment_transactions row, and the
 * amount must match that row exactly — the relay can never start a
 * collection the tickets app did not already record.
 */
export const Route = createFileRoute("/api/public/lenco-relay")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: setting } = await supabaseAdmin
          .from("tkt_private_settings" as any)
          .select("value")
          .eq("key", "lenco_relay_secret")
          .maybeSingle();
        const expected = (setting as any)?.value as string | undefined;
        const auth = request.headers.get("authorization") || "";
        const supplied = auth.startsWith("Bearer ") ? auth.slice(7) : "";
        if (
          !expected ||
          supplied.length !== expected.length ||
          !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
        ) {
          return new Response("Not found", { status: 404 });
        }

        let body: any;
        try {
          body = await request.json();
        } catch {
          return Response.json({ ok: false, error: "Bad JSON" }, { status: 400 });
        }

        const { initiateMobileMoney, getCollectionStatus, normalizeZmPhone } = await import(
          "@/lib/lenco.server"
        );

        try {
          if (body.action === "status") {
            const reference = String(body.reference ?? "");
            if (!reference) {
              return Response.json({ ok: false, error: "reference required" }, { status: 400 });
            }
            const remote = await getCollectionStatus(
              reference,
              body.providerId ? String(body.providerId) : null,
            );
            return Response.json({ ok: true, data: remote });
          }

          if (body.action === "mobile-money") {
            const reference = String(body.reference ?? "");
            const operator = String(body.operator ?? "");
            if (!["mtn", "airtel", "zamtel"].includes(operator)) {
              return Response.json({ ok: false, error: "Unsupported operator" }, { status: 400 });
            }
            const phone = normalizeZmPhone(String(body.phone ?? ""));
            const { data: tx } = await supabaseAdmin
              .from("payment_transactions")
              .select("id, amount, status, item_type")
              .eq("id", reference)
              .maybeSingle();
            if (!tx || tx.item_type !== "ticket_order") {
              return Response.json(
                { ok: false, error: "Unknown ticket payment reference" },
                { status: 400 },
              );
            }
            if (tx.status !== "pending" && tx.status !== "processing") {
              return Response.json(
                { ok: false, error: `Payment already ${tx.status}` },
                { status: 409 },
              );
            }
            const result = await initiateMobileMoney({
              amount: Number(tx.amount),
              reference,
              operator: operator as "mtn" | "airtel" | "zamtel",
              phone,
              narration: "Wesu Tickets purchase",
            });
            return Response.json({ ok: true, data: result });
          }

          return Response.json({ ok: false, error: "Unknown action" }, { status: 400 });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error("[Lenco relay]", body?.action, message);
          return Response.json({ ok: false, error: message }, { status: 502 });
        }
      },
    },
  },
} as any);
