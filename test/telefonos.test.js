import assert from "node:assert/strict";
import { test } from "node:test";
import { digitosDictados } from "../src/telefonos.js";

test("lee números dictados y no adivina cuando son ambiguos", () => {
  for (const [dicho, digitos] of [
    ["Cinco cinco. siete ocho noventa dieciséis noventa.", "5578901690"],
    ["cincuenta y cinco, cuarenta y tres, cero ocho, doce, noventa", "5543081290"],
    ["Cinco cinco, diez diez, catorce veinticinco treinta.", "551010142530"],
    ["55 7890 1690", "5578901690"],
    ["cincuenta cinco diez", ""], ["doble cinco diez", ""], ["mi número es cinco", ""], ["", ""],
  ]) assert.equal(digitosDictados(dicho), digitos, dicho);
});
