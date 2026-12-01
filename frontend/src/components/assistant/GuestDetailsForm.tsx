import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import {
  checkGuestDetails,
  type GuestDetails,
  type GuestErrors,
  MAX_GUEST_EMAIL,
  MAX_GUEST_NAME,
} from "../../utils/supportView";

/** SCRUM-47. A guest says who they are before writing to a person. */
export function GuestDetailsForm({
  initial,
  focusOnShow,
  onSubmit,
}: {
  initial: GuestDetails | null;
  focusOnShow: boolean;
  onSubmit: (details: GuestDetails) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [errors, setErrors] = useState<GuestErrors>({});
  const nameInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const ids = useId();

  useEffect(() => {
    if (focusOnShow) nameInput.current?.focus({ preventScroll: true });
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const checked = checkGuestDetails({ name, email });
    setErrors(checked.errors);
    if (checked.errors.name) nameInput.current?.focus();
    else if (checked.errors.email) emailInput.current?.focus();
    else onSubmit(checked.details);
  };

  const field = (
    key: keyof GuestDetails,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> & { ref: React.Ref<HTMLInputElement> },
  ) => (
    <label>
      {label}
      <input
        {...props}
        required
        aria-invalid={errors[key] ? true : undefined}
        aria-describedby={errors[key] ? `${ids}${key}` : undefined}
      />
      {errors[key] && (
        <span className="support-error" id={`${ids}${key}`} role="alert">
          {errors[key]}
        </span>
      )}
    </label>
  );

  return (
    // noValidate: the messages below the fields replace the browser's own bubbles.
    <form className="support-details" onSubmit={submit} noValidate>
      {field("name", "Your name", {
        ref: nameInput,
        value: name,
        onChange: (event) => setName(event.target.value),
        maxLength: MAX_GUEST_NAME,
        autoComplete: "name",
      })}
      {field("email", "Your email", {
        ref: emailInput,
        value: email,
        onChange: (event) => setEmail(event.target.value),
        type: "email",
        maxLength: MAX_GUEST_EMAIL,
        autoComplete: "email",
      })}
      <button type="submit" className="support-primary">
        Continue
      </button>
    </form>
  );
}
