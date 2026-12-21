import { createFileRoute, Link } from "@tanstack/react-router";
import { canonicalLink } from "@/lib/seo";
export const Route = createFileRoute("/delete-account")({
  head: () => ({
    links: [canonicalLink("/delete-account")],
    meta: [
    { title: "Delete Your Account — Wesu+" },
      { name: "description", content: "How to delete your Wesu+ account and what data is deleted or retained." },
    ],
  }),
  component: DeleteAccountPage,
});
function DeleteAccountPage() {
  return (
    <div className="min-h-screen pb-28"><div className="max-w-3xl mx-auto px-6 py-16 space-y-6">
      <h1 className="text-4xl font-bold">Delete your Wesu+ account</h1>
      <p>Wesu+ is operated by WESU MUSIC ZAMBIA, Lusaka, Zambia.</p>
      <h2 className="text-2xl font-semibold">In the app or on the website</h2>
      <p>Sign in, open <strong>Profile</strong>, choose <strong>Delete account</strong>, and confirm by typing DELETE. Deletion starts immediately.</p>
      <h2 className="text-2xl font-semibold">Without signing in</h2>
      <p>Use our <Link className="underline" to="/contact">contact page</Link> with subject “Account deletion” from your account email. We verify ownership before deleting, and complete verified requests within 30 days.</p>
      <h2 className="text-2xl font-semibold">What is deleted</h2>
      <p>Your account, profile, library, likes, playlists, downloads entitlement and sign-in credentials are deleted or anonymised.</p>
      <h2 className="text-2xl font-semibold">What may be retained</h2>
      <p>Transaction, tax, fraud-prevention and legal records may be retained where Zambian law or payment reconciliation requires it, separated from your deleted profile and kept only for the required period. Content you published as an artist may need a separate rights review before removal where other users purchased it.</p>
      <p>Deleting your account is permanent and purchased access cannot be restored.</p>
    </div></div>
  );
}
