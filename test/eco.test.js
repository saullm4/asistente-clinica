import test from "node:test";
import assert from "node:assert/strict";
import { FiltroEco, SILENCIO } from "../src/eco.js";

const ELLA = Buffer.alloc(160, 0x11), ECO = Buffer.alloc(160, 0xc6), PACIENTE = Buffer.alloc(160, 0x12); // el eco, unos 20 dB más bajo
const pasar = (f, n, linea, ella) => { const r = []; for (let i = 0; i < n; i++) { if (ella) f.hablo(ella); r.push(...f.oye(linea)); } return r; };
const conSaludo = (eco = ECO) => { const f = new FiltroEco(); const r = pasar(f, 200, eco, ELLA); return { f, r }; };

test("el eco no pasa mientras ella habla ni justo después", () => {
  const { f, r } = conSaludo();
  r.push(...pasar(f, 45, ECO));
  assert.ok(r.every((x) => x === SILENCIO));
});

test("quien la interrumpe se oye desde el principio, y al callar se vuelve a cerrar", () => {
  const { f } = conSaludo();
  const r = pasar(f, 25, PACIENTE, ELLA);
  assert.equal(r.filter((x) => x === PACIENTE).length, 25);
  pasar(f, 60, ECO, ELLA);
  assert.equal(f.abierto, false);
  const despues = pasar(f, 100, ECO, ELLA);
  assert.ok(despues.every((x) => x === SILENCIO));
});

test("lo que se manda de golpe al abrir se compensa: no se acumula retraso", () => {
  const { f } = conSaludo();
  const r = [...pasar(f, 30, PACIENTE, ELLA), ...pasar(f, 100, ECO, ELLA)];
  assert.equal(r.length, 130);
});

test("un ruido corto no la interrumpe", () => {
  const { f } = conSaludo();
  assert.ok([...pasar(f, 3, PACIENTE, ELLA), ...pasar(f, 40, ECO, ELLA)].every((x) => x === SILENCIO));
});

test("cuando ella no habla se oye todo, también lo que se dice bajito", () => {
  const { f } = conSaludo();
  pasar(f, 70, SILENCIO);
  assert.ok(pasar(f, 20, ECO).every((x) => x === ECO));
});

test("quien contesta rápido se oye completo, aunque hable bajito y sin que el filtro se ponga más exigente", () => {
  for (const callada of [25, 35, 45, 55]) {
    const { f } = conSaludo(), bajito = Buffer.alloc(160, 0xb6); // unos 14 dB más bajo que ella
    for (let k = 0; k < 4; k++) {
      pasar(f, 50, SILENCIO, ELLA);
      pasar(f, callada, SILENCIO);
      const r = [...pasar(f, 20, bajito), ...pasar(f, 80, SILENCIO)];
      assert.equal(r.filter((x) => x === bajito).length, 20, `a los ${callada * 20} ms`);
    }
    assert.equal(f.umbral, -13);
  }
});

test("si el teléfono regresa mucho eco desde el saludo, se vuelve más exigente", () => {
  const { f } = conSaludo(Buffer.alloc(160, 0xa9)); // unos 9 dB más bajo
  assert.ok(f.umbral > -13);
});
