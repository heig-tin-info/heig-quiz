import type { ReactNode } from "react";

import { Card, SectionHeading } from "../ui";

/** A section of the gallery: a heading and a row of specimens. */
export function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <SectionHeading title={title} />
      <Card className="flex flex-wrap items-center gap-6">{children}</Card>
    </section>
  );
}
