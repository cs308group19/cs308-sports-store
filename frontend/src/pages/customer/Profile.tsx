import { useState, type FormEvent } from "react";
import { useAuth } from "../../auth/AuthProvider";
import { profileEdit } from "../../auth/profileFields";
import type { SessionUser } from "../../auth/types";
import { type View } from "../../app/navigation";
import { SupportCard } from "../../components/support/SupportCard";
import type { SupportList } from "../../components/support/useSupportList";
import { Button } from "../../components/ui/Button";
import { ApiError } from "../../lib/api";
import type { SupportId } from "../../services/supportApi";
import { profileDetails } from "./profileDetails";

/**
 * SCRUM-43/65 and SCRUM-124. Profile of the signed-in customer. The data is the user that
 * GET /api/auth/me returned, so each account only ever sees its own details. Customers can add or
 * change their tax ID and home address, saved through PATCH /api/auth/me.
 */
export function Profile({
  user,
  navigate,
  support,
  openSupportRequest,
}: {
  user: SessionUser;
  navigate: (v: View) => void;
  /** SCRUM-116. Customers only: staff accounts have no requests of their own. */
  support: SupportList;
  openSupportRequest: (id: SupportId) => void;
}) {
  const { updateProfile } = useAuth();
  const details = profileDetails(user);
  const isCustomer = user.role === "Customer";
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const startEditing = () => {
    setEditing(true);
    setError("");
    setSaved(false);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const edit = profileEdit(user, {
      taxId: String(form.get("taxId") ?? ""),
      homeAddress: String(form.get("homeAddress") ?? ""),
    });
    if (!edit.ok) {
      setError(edit.error);
      return;
    }
    if (Object.keys(edit.changes).length === 0) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await updateProfile(edit.changes);
      setEditing(false);
      setSaved(true);
    } catch (failure) {
      setError(
        failure instanceof ApiError || failure instanceof Error
          ? failure.message
          : "Could not save your details. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page narrow">
      <div className="page-heading">
        <span className="eyebrow">Your account</span>
        <h1>Your profile</h1>
      </div>
      <section className="panel profile-form" aria-label="Profile details">
        <div className="avatar" aria-hidden="true">
          {details.initials}
        </div>
        {editing ? (
          <form className="profile-edit" onSubmit={save} aria-busy={saving}>
            <dl className="profile-details">
              <div>
                <dt>Full name</dt>
                <dd>{details.name}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{details.email}</dd>
              </div>
            </dl>
            <label>
              Tax ID
              <input
                name="taxId"
                maxLength={32}
                autoComplete="off"
                defaultValue={user.taxId ?? ""}
                placeholder="Tax identification number"
              />
            </label>
            <label>
              Home address
              <textarea
                name="homeAddress"
                maxLength={500}
                rows={3}
                defaultValue={user.homeAddress ?? ""}
                placeholder="Street, city, postal code"
              />
            </label>
            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}
            <div className="profile-actions">
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save changes"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <>
            <dl className="profile-details">
              <div>
                <dt>Full name</dt>
                <dd>{details.name}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{details.email}</dd>
              </div>
              <div>
                <dt>Tax ID</dt>
                <dd className={user.taxId?.trim() ? "" : "empty"}>{details.taxId}</dd>
              </div>
              <div>
                <dt>Home address</dt>
                <dd className={user.homeAddress?.trim() ? "" : "empty"}>{details.address}</dd>
              </div>
            </dl>
            {saved && <p role="status">Your details were saved.</p>}
            <div className="profile-actions">
              {isCustomer && (
                <Button variant="outline" onClick={startEditing}>
                  Edit details
                </Button>
              )}
              <Button variant="outline" onClick={() => navigate("orders")}>
                View your orders
              </Button>
            </div>
          </>
        )}
      </section>
      {isCustomer && (
        <SupportCard
          support={support}
          open={openSupportRequest}
          seeAll={() => navigate("support-requests")}
        />
      )}
    </div>
  );
}
