"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { TAX_RATE_PRESETS, pctToBp } from "@/lib/catalog-tax";

const CUSTOM = "otra";

/**
 * Impuesto de un artículo: las tasas comunes o cualquier otra (cada país tiene la suya). `value` es la tasa en
 * centésimas de punto como texto ("1600"); "" = sin definir.
 */
export function TaxRateSelect({
  id,
  value,
  onChange,
  className,
  title,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  className: string;
  title?: string;
}) {
  const isPreset = value === "" || TAX_RATE_PRESETS.some((t) => String(t.bp) === value);
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState("");
  const showInput = custom || !isPreset;
  // Lo tecleado manda mientras signifique lo mismo que `value`; si el valor cambió por fuera, se muestra el guardado.
  const shown = String(pctToBp(text) ?? "") === value ? text : value === "" ? "" : String(Number(value) / 100);

  return (
    <div className="flex items-center gap-1.5">
      <select
        id={id}
        title={title}
        className={className}
        value={showInput ? CUSTOM : value}
        onChange={(e) => {
          const other = e.target.value === CUSTOM;
          setCustom(other);
          setText("");
          onChange(other ? "" : e.target.value);
        }}
      >
        <option value="">sin definir</option>
        {TAX_RATE_PRESETS.map((t) => (
          <option key={t.bp} value={String(t.bp)}>
            {t.label}
          </option>
        ))}
        <option value={CUSTOM}>Otra tasa…</option>
      </select>
      {showInput && (
        <>
          <Input
            aria-label="Tasa de impuesto (%)"
            inputMode="decimal"
            placeholder="Ej. 21"
            className="h-7 w-20 shrink-0 px-2 text-xs"
            value={shown}
            onChange={(e) => {
              setText(e.target.value);
              const bp = pctToBp(e.target.value);
              onChange(bp === null ? "" : String(bp));
            }}
          />
          <span className="text-xs text-muted-foreground">%</span>
        </>
      )}
    </div>
  );
}
