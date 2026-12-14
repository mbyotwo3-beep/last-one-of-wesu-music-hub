import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Server-safe app URL — window doesn't exist in server functions.
function appUrl() {
  return process.env.APP_URL || "https://www.wesuplus.com";
}

async function audit(
  actorId: string,
  action: string,
  target_type?: string,
  target_id?: string,
  meta: any = {},
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin
    .from("audit_log")
    .insert({ actor_id: actorId, action, target_type, target_id, meta });
}

/**
 * Invite a non-registered artist via email for a feature on a song
 * Creates a pending invitation and returns a registration link
 */
export const inviteArtistForFeature = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (d: {
      song_id: string;
      email: string;
      artist_name?: string;
      role?: "main" | "featured" | "producer" | "writer" | "remixer";
      split_pct?: number;
    }) => d,
  )
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;

    // Validate split percentage
    if (data.split_pct !== undefined) {
      if (!Number.isFinite(data.split_pct) || data.split_pct < 0 || data.split_pct > 100) {
        throw new Error("split_pct must be between 0 and 100");
      }
    }

    // Check if user is an approved artist
    const { data: artist } = await supabase
      .from("artists")
      .select("id, name")
      .eq("user_id", userId)
      .eq("status", "approved")
      .maybeSingle();
    if (!artist) throw new Error("You must be an approved artist to send feature invitations");

    // Check if song belongs to this artist
    const { data: song } = await supabase
      .from("songs")
      .select("id, title, artist_id")
      .eq("id", data.song_id)
      .eq("artist_id", (artist as any).id)
      .maybeSingle();
    if (!song) throw new Error("Song not found or you don't have permission");

    // Check if email already exists as a user
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: usersData } = await supabaseAdmin.auth.admin.listUsers();
    const existingUser = usersData?.users?.find(
      (u) => u.email?.toLowerCase() === data.email.toLowerCase(),
    );

    if (existingUser) {
      // User already exists, check if they have an artist profile
      const { data: existingArtist } = await supabaseAdmin
        .from("artists")
        .select("id, name, status")
        .eq("user_id", existingUser.id)
        .maybeSingle();

      if (existingArtist && existingArtist.status === "approved") {
        // Artist exists and is approved — insert the collaborator row
        // directly (server functions can't be invoked as plain functions).
        const { data: targetSong } = await supabaseAdmin
          .from("songs")
          .select("id")
          .eq("id", data.song_id)
          .eq("artist_id", (artist as any).id)
          .maybeSingle();
        if (!targetSong) throw new Error("Song not found or you don't have permission");
        const { data: splits } = await supabaseAdmin
          .from("song_collaborators")
          .select("split_pct")
          .eq("song_id", data.song_id);
        const total = (splits ?? []).reduce((s: number, r: any) => s + Number(r.split_pct ?? 0), 0);
        const pct = data.split_pct || 0;
        if (total + pct > 100) {
          throw new Error(`Total splits would exceed 100% (currently ${total}%)`);
        }
        const { error: collabError } = await supabaseAdmin.from("song_collaborators").insert({
          song_id: data.song_id,
          artist_id: existingArtist.id,
          role: data.role || "featured",
          split_pct: pct,
          invited_by: userId,
          accepted: false,
        } as any);
        if (collabError) throw new Error(collabError.message);
        return {
          ok: true,
          existingUser: true,
          message: "Artist already registered. Collaborator invite sent directly.",
        };
      }

      // User exists but no artist profile or not approved
      throw new Error(
        "User exists but doesn't have an approved artist profile. Please ask them to apply as an artist first.",
      );
    }

    // Create invitation in invitations table
    const { data: invitation, error } = await supabaseAdmin
      .from("invitations")
      .insert({
        kind: "feature_request",
        from_user_id: userId,
        to_email: data.email.toLowerCase(),
        payload: {
          song_id: data.song_id,
          song_title: (song as any).title,
          artist_name: data.artist_name,
          role: data.role || "featured",
          split_pct: data.split_pct || 0,
          invited_by_artist_id: (artist as any).id,
          invited_by_artist_name: (artist as any).name,
        },
        status: "pending",
      } as any)
      .select("id")
      .single();

    if (error) throw new Error(error.message);

    // Sign-in link with invitation context (/auth consumes `invite` after
    // sign-in/up — there is no /register route).
    const registrationLink = `${appUrl()}/auth?invite=${(invitation as any).id}&type=feature`;

    await audit(userId, "feature_invite.create", "invitation", (invitation as any).id, {
      to_email: data.email,
      song_id: data.song_id,
    });

    return {
      ok: true,
      existingUser: false,
      invitation_id: (invitation as any).id,
      registration_link: registrationLink,
      message: "Invitation created. Share this registration link with the artist.",
    };
  });

/**
 * Invite a non-registered label via email for a label release
 * Creates a pending invitation and returns a registration link
 */
export const inviteLabelForRelease = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { song_id?: string; album_id?: string; email: string; label_name?: string }) => d)
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;

    // Check if user is an approved artist
    const { data: artist } = await supabase
      .from("artists")
      .select("id, name")
      .eq("user_id", userId)
      .eq("status", "approved")
      .maybeSingle();
    if (!artist) throw new Error("You must be an approved artist to send label invitations");

    // Validate that either song_id or album_id is provided
    if (!data.song_id && !data.album_id) {
      throw new Error("Either song_id or album_id must be provided");
    }

    // Verify ownership of the song/album
    if (data.song_id) {
      const { data: song } = await supabase
        .from("songs")
        .select("id, title, artist_id")
        .eq("id", data.song_id)
        .eq("artist_id", (artist as any).id)
        .maybeSingle();
      if (!song) throw new Error("Song not found or you don't have permission");
    }

    if (data.album_id) {
      const { data: album } = await supabase
        .from("albums")
        .select("id, title, artist_id")
        .eq("id", data.album_id)
        .eq("artist_id", (artist as any).id)
        .maybeSingle();
      if (!album) throw new Error("Album not found or you don't have permission");
    }

    // Check if email already exists as a user
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: usersData } = await supabaseAdmin.auth.admin.listUsers();
    const existingUser = usersData?.users?.find(
      (u) => u.email?.toLowerCase() === data.email.toLowerCase(),
    );

    if (existingUser) {
      // User already exists, check if they have a label
      const { data: existingLabel } = await supabaseAdmin
        .from("labels")
        .select("id, name, status, owner_user_id")
        .eq("owner_user_id", existingUser.id)
        .maybeSingle();

      if (existingLabel && existingLabel.status === "approved") {
        // Label exists and is approved, user should use existing label invitation system
        throw new Error(
          "Label already registered. Please use the label dashboard to invite artists.",
        );
      }

      // User exists but no label or not approved
      throw new Error(
        "User exists but doesn't have an approved label. Please ask them to apply as a label first.",
      );
    }

    // Create invitation in invitations table
    const { data: invitation, error } = await supabaseAdmin
      .from("invitations")
      .insert({
        kind: "label_apply",
        from_user_id: userId,
        to_email: data.email.toLowerCase(),
        payload: {
          song_id: data.song_id,
          album_id: data.album_id,
          label_name: data.label_name,
          invited_by_artist_id: (artist as any).id,
          invited_by_artist_name: (artist as any).name,
        },
        status: "pending",
      } as any)
      .select("id")
      .single();

    if (error) throw new Error(error.message);

    // Sign-in link with invitation context (/auth consumes `invite` after
    // sign-in/up — there is no /register route).
    const registrationLink = `${appUrl()}/auth?invite=${(invitation as any).id}&type=label`;

    await audit(userId, "label_invite.create", "invitation", (invitation as any).id, {
      to_email: data.email,
      song_id: data.song_id,
      album_id: data.album_id,
    });

    return {
      ok: true,
      existingUser: false,
      invitation_id: (invitation as any).id,
      registration_link: registrationLink,
      message: "Invitation created. Share this registration link with the label.",
    };
  });

/**
 * Accept invitation after registration
 *
 * NOTE: there is deliberately no public "invitation details" endpoint — the
 * invite is consumed post-auth by acceptInvitation below, which verifies the
 * caller's email matches the invitee. A public details endpoint would let
 * anyone enumerate invitation UUIDs and read their payloads.
 */
export const acceptInvitation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { invitation_id: string }) => d)
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Match the invitation against the caller's real email — context carries
    // no email claim, so the old filter never matched and every accept failed.
    const { data: caller } = await supabase.auth.getUser();
    const callerEmail = caller?.user?.email?.toLowerCase() ?? null;

    const { data: invitation } = await supabaseAdmin
      .from("invitations")
      .select("*")
      .eq("id", data.invitation_id)
      .eq("status", "pending")
      .maybeSingle();

    if (!invitation) {
      throw new Error("Invitation not found or already processed");
    }
    const invitedEmail = ((invitation as any).to_email as string | null)?.toLowerCase() ?? null;
    if (!callerEmail || !invitedEmail || callerEmail !== invitedEmail) {
      throw new Error("This invitation was sent to a different email address");
    }

    const kind = (invitation as any).kind;
    const payload = (invitation as any).payload;

    if (kind === "feature_request") {
      // After user becomes an approved artist, create the collaborator entry
      const { data: artist } = await supabaseAdmin
        .from("artists")
        .select("id")
        .eq("user_id", userId)
        .eq("status", "approved")
        .maybeSingle();

      if (!artist) {
        throw new Error("You must have an approved artist profile to accept feature invitations");
      }

      const { error } = await supabaseAdmin.from("song_collaborators").insert({
        song_id: payload.song_id,
        artist_id: (artist as any).id,
        role: payload.role || "featured",
        split_pct: payload.split_pct || 0,
        invited_by: (invitation as any).from_user_id,
        accepted: true,
      } as any);

      if (error) throw new Error(error.message);
    } else if (kind === "label_apply") {
      // After user becomes an approved label, the label can then invite the artist
      const { data: label } = await supabaseAdmin
        .from("labels")
        .select("id")
        .eq("owner_user_id", userId)
        .eq("status", "approved")
        .maybeSingle();

      if (!label) {
        throw new Error("You must have an approved label to accept label invitations");
      }

      // Finish the flow: create the label->artist invitation the artist
      // then accepts/declines in their dashboard (labels.functions
      // respondToLabelInvite). Idempotent: an existing relationship in
      // any status is left untouched instead of erroring the accept.
      const artistId = payload?.invited_by_artist_id;
      if (!artistId) throw new Error("Invitation is missing the artist reference");
      const { data: existing } = await supabaseAdmin
        .from("label_artists")
        .select("id")
        .eq("label_id", (label as any).id)
        .eq("artist_id", artistId)
        .maybeSingle();
      if (!existing) {
        const { error: linkErr } = await supabaseAdmin.from("label_artists").insert({
          label_id: (label as any).id,
          artist_id: artistId,
          status: "invited",
        } as any);
        if (linkErr) throw new Error(linkErr.message);
      }
    }

    // Update invitation status
    await supabaseAdmin
      .from("invitations")
      .update({
        status: "accepted",
        responded_at: new Date().toISOString(),
        to_user_id: userId,
      } as any)
      .eq("id", data.invitation_id);

    await audit(userId, "invitation.accept", "invitation", data.invitation_id, {
      kind,
    });

    return { ok: true };
  });
