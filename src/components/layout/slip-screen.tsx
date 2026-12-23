"use client";

import { type ReactNode } from "react";
import { BackLink } from "./back-link";
import { useCurrentFarm } from "./farm-gate";
import { LangOrderToggle } from "./lang-order-toggle";
import { LeavePrompt } from "./leave-prompt";

/** Frame for one slip (F2–F5): back link + farm, no tab bar so the sticky Save owns the bottom. */
export function SlipScreen({ children, backHref = "/farm", wide }: { children: ReactNode; backHref?: string; /** IGP / OGP / SIS: room for the item table on a desktop. */ wide?: boolean }) {
  const { farm } = useCurrentFarm();
  const width = wide ? "max-w-3xl lg:max-w-7xl" : "max-w-3xl lg:max-w-5xl";

  return (
    <>
      <header className="border-b border-line bg-surface">
        <div className={`mx-auto flex items-center justify-between gap-3 px-4 py-2 ${width}`}>
          <BackLink href={backHref} />
          <div className="flex items-center gap-3">
            <span className="font-semibold">{farm.name}</span>
            <LangOrderToggle />
          </div>
        </div>
      </header>
      <main className={`mx-auto px-4 pt-4 ${width}`}>{children}</main>
      <LeavePrompt />
    </>
  );
}
