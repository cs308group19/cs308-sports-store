import { useLayoutEffect, useRef } from "react";
import {
  AUTH_LOGO_SCALE,
  computeLogoFlight,
  logoFlightDuration,
  LOGO_FLIGHT_EASING,
  readTargetLogoRect,
  type BrandLogoSlot,
  type LogoRect,
} from "../../utils/logoFlight";
import { Logo } from "./Logo";

export interface LogoFlight {
  id: number;
  from: LogoRect;
  target: BrandLogoSlot;
  backdrop: string;
}

/**
 * Animates the RALLY brand logo smoothly between the top-left header slot and the auth left panel
 * (and back) while scaling seamlessly between 1x and the larger auth size.
 */
export function BrandLogoFlight({
  flight,
  onDone,
}: {
  flight: LogoFlight;
  onDone: (id: number) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || typeof box.animate !== "function") {
      onDoneRef.current(flight.id);
      return;
    }

    const to = readTargetLogoRect(flight.target);
    const natural = { width: box.offsetWidth, height: box.offsetHeight };
    const motion = to ? computeLogoFlight(flight.from, to, natural) : null;
    if (!motion) {
      onDoneRef.current(flight.id);
      return;
    }

    let active = true;
    const finish = () => {
      if (!active) return;
      active = false;
      onDoneRef.current(flight.id);
    };

    const animation = box.animate(
      [{ transform: motion.fromTransform }, { transform: motion.toTransform }],
      {
        duration: logoFlightDuration(flight.target),
        easing: LOGO_FLIGHT_EASING,
        fill: "forwards",
      },
    );
    animation.onfinish = finish;

    const onResize = () => {
      animation.cancel();
      finish();
    };
    window.addEventListener("resize", onResize);

    return () => {
      active = false;
      window.removeEventListener("resize", onResize);
      animation.onfinish = null;
      animation.cancel();
    };
  }, [flight]);

  return (
    <div
      ref={boxRef}
      className="logo-flight"
      aria-hidden="true"
      style={{ ["--logo-scale" as string]: String(AUTH_LOGO_SCALE) }}
    >
      <Logo backdrop={flight.backdrop} brandSlot="flight" />
    </div>
  );
}
