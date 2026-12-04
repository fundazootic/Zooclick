import { describe, expect, it } from "vitest";
import { buildCsv, csvCell, parseParticipantsCsv } from "./csv";

describe("CSV", () => {
  it("escapa valores y neutraliza fórmulas", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("a;b")).toBe('"a;b"');
    expect(csvCell('di "hola"')).toBe('"di ""hola"""');
    expect(csvCell('di "hola";')).toBe('"di ""hola"";"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(4.75)).toBe("4.75");
  });

  it("genera CSV con BOM para Excel", () => {
    const csv = buildCsv(["a", "b"], [[1, "x"]]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("a;b\r\n1;x");
  });

  it("importa participantes con encabezados en español y separador ;", () => {
    const text =
      "Nombre;Código;Familia;Autoriza nombre\nAna;P1;Fam A;sí\nLuis;P2;Fam A;no\n;P3;Fam B;si\nEva;P1;Fam C;si\n";
    const res = parseParticipantsCsv(text);
    expect(res.rows).toEqual([
      {
        full_name: "Ana",
        internal_code: "P1",
        family_label: "Fam A",
        reveal_name_authorized: true,
      },
      {
        full_name: "Luis",
        internal_code: "P2",
        family_label: "Fam A",
        reveal_name_authorized: false,
      },
    ]);
    expect(res.errors.map((e) => e.line)).toEqual([4, 5]);
  });

  it("la familia es opcional (código general del evento)", () => {
    const res = parseParticipantsCsv(
      "nombre,codigo,autoriza_nombre\nAna,P1,si\nLuis,P2,\n",
    );
    expect(res.errors).toEqual([]);
    expect(res.rows.map((r) => r.family_label)).toEqual(["", ""]);
  });

  it("importa 80 participantes", () => {
    const lines = ["nombre,codigo,familia,autoriza_nombre"];
    for (let i = 1; i <= 80; i++)
      lines.push(`Niño ${i},P${i},Familia ${Math.ceil(i / 1.4)},si`);
    const res = parseParticipantsCsv(lines.join("\n"));
    expect(res.errors).toEqual([]);
    expect(res.rows).toHaveLength(80);
  });
});
