import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { supabase } from "../../lib/supabase";

export function ConfirmEmailPage({ tokenHash }: { tokenHash: string }) {
  const [submitting, setSubmitting] = useState(false);
  const [expired, setExpired] = useState(!tokenHash);
  const [failed, setFailed] = useState(false);

  const confirm = async () => {
    setSubmitting(true);
    setFailed(false);
    try {
      // Use the signup token only after the visitor clicks the button.
      const { data, error } = await supabase.auth.verifyOtp({ type: "signup", token_hash: tokenHash });
      if (error?.code === "otp_expired") {
        setExpired(true);
      } else if (error || !data.session) {
        setFailed(true);
      } else {
        window.location.replace("/");
      }
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="app app--shop">
      <main className="page narrow">
        <div className="page-heading">
          <h1>Confirm your email address</h1>
          <p>Confirm your address to activate your RALLY account and sign in.</p>
        </div>
        {expired ? (
          <p role="alert" className="auth-error">This confirmation link is invalid or expired.</p>
        ) : (
          <>
            {failed && (
              <p role="alert" className="auth-error">Could not confirm your email. Please try again.</p>
            )}
            <Button type="button" disabled={submitting} onClick={() => void confirm()}>
              {submitting ? "Confirming…" : "Confirm email"}
            </Button>
          </>
        )}{" "}
        <Button
          type="button"
          variant="ghost"
          disabled={submitting}
          onClick={() => window.location.replace("/auth")}
        >
          Back to login
        </Button>
      </main>
    </div>
  );
}
