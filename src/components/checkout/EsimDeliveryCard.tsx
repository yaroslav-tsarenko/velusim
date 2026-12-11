"use client";

import { useState } from "react";
import { QrCode } from "./QrCode";
import { Bolt, Check } from "@/components/ui/icons";

export interface DeliveredEsim {
  esimRef: string;
  title: string;
  flag: string;
  dataLabel: string;
  days: number;
  activationCode: string;
  smdpAddress: string;
}

/** QR code, SM-DP+ address and activation code for one issued eSIM. */
/** `LPA:1$smdp.io$K2-ABC` → `K2-ABC`: what a phone asks for on manual install. */
function manualCode(activationCode: string): string {
  return activationCode.startsWith("LPA:") ? (activationCode.split("$")[2] ?? activationCode) : activationCode;
}

export function EsimDeliveryCard({
  esim,
  index,
  total,
  children,
}: {
  esim: DeliveredEsim;
  /** Position in a multi-eSIM order (1-based); hidden for single orders. */
  index?: number;
  total?: number;
  /** Extra actions under the copy button (e.g. invoice download). */
  children?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="glass aurora-edge relative grid gap-6 overflow-hidden rounded-panel p-6 shadow-aurora sm:p-8 md:grid-cols-[auto_1fr] md:items-center">
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px animate-border-signal" />
      <div className="mx-auto animate-fade-up">
        <QrCode value={esim.activationCode} />
      </div>
      <div>
        <p className="eyebrow flex items-center gap-1.5">
          <Bolt className="size-3.5 text-emerald" />
          {total && total > 1 ? `eSIM ${index} of ${total} · scan to install` : "Scan to install"}
        </p>
        <h3 className="mt-1 font-display text-2xl text-ink">
          <span aria-hidden className="mr-1.5">{esim.flag}</span>
          {esim.title}
        </h3>
        <p className="mt-1 text-sm text-ink-muted">
          {esim.dataLabel} · {esim.days} days validity
        </p>

        <div className="mt-4 space-y-1.5 rounded-field bg-surface p-4 font-mono text-xs text-ink">
          <p className="flex justify-between gap-2">
            <span className="text-ink-muted">SM-DP+</span>
            <span>{esim.smdpAddress}</span>
          </p>
          <p className="flex flex-col gap-1">
            <span className="text-ink-muted">Activation code</span>
            <span className="break-all">{manualCode(esim.activationCode)}</span>
          </p>
        </div>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(manualCode(esim.activationCode));
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
            className="inline-flex h-10 items-center gap-2 rounded-full glass px-4 text-sm font-medium text-ink hover:border-emerald"
          >
            {copied ? (
              <>
                <Check className="size-4 text-emerald" /> Copied
              </>
            ) : (
              "Copy activation code"
            )}
          </button>
          {children}
        </div>
      </div>
    </div>
  );
}
