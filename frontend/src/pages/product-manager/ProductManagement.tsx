import { useLayoutEffect, useRef, useState } from "react";
import { DashboardShell } from "../../components/layout/DashboardShell";
import { CatalogueManagement } from "./CatalogueManagement";
import { CatalogueMedia } from "./CatalogueMedia";
import type { Notify } from "../../components/ui/Toast";

type Section = "management" | "media";

export interface CataloguePanelProps {
  notify: Notify;
  userId?: string;
  busy: boolean;
  runMutation: (work: () => Promise<void>) => Promise<void>;
}

export function ProductManagement({
  notify,
  userId,
}: {
  notify: CataloguePanelProps["notify"];
  userId?: string;
}) {
  const [section, setSection] = useState<Section>("management");
  const [busy, setBusy] = useState(false);
  const mutationInFlight = useRef(false);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function runMutation(work: () => Promise<void>) {
    if (!mounted.current || mutationInFlight.current) return;
    mutationInFlight.current = true;
    setBusy(true);
    try {
      await work();
    } finally {
      mutationInFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function switchSection(next: Section) {
    if (!mutationInFlight.current) setSection(next);
  }

  const panelProps: CataloguePanelProps = {
    notify: (message, tone) => {
      if (mounted.current) notify(message, tone);
    },
    userId,
    busy,
    runMutation,
  };

  return (
    <DashboardShell eyebrow="Catalog operations" title="Products & media">
      <div className="pm-media-tabs" role="group" aria-label="Catalogue sections">
        <button
          type="button"
          aria-pressed={section === "management"}
          className={section === "management" ? "active" : undefined}
          disabled={busy}
          onClick={() => switchSection("management")}
        >
          Products & stock
        </button>
        <button
          type="button"
          aria-pressed={section === "media"}
          className={section === "media" ? "active" : undefined}
          disabled={busy}
          onClick={() => switchSection("media")}
        >
          Product & category photos
        </button>
      </div>

      {/* Remount the selected view so it reads the latest catalogue after changes in either view. */}
      {section === "management" ? <CatalogueManagement {...panelProps} /> : <CatalogueMedia {...panelProps} />}
    </DashboardShell>
  );
}
