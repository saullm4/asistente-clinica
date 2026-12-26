// Arma archivos de Excel (.xlsx): un zip con unas cuantas hojas XML. El texto siempre se guarda como texto,
// así que un nombre que empiece con "=" nunca se vuelve fórmula.
import { strToU8, zipSync } from "fflate";

const xml = (s) => String(s ?? "").toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const CABEZA = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = "http://schemas.openxmlformats.org", HOJA = `${NS}/spreadsheetml/2006/main`, REL = `${NS}/officeDocument/2006/relationships`;
const letra = (i) => String.fromCharCode(65 + i); // hasta 26 columnas

// Número de estilo dentro de cellXfs (abajo, en el mismo orden).
const ESTILO = { titulo: 1, nota: 2, encabezado: 3, texto: 4, fecha: 5, hora: 6, dinero: 7, duracion: 8 };
const ESTILOS = `${CABEZA}<styleSheet xmlns="${HOJA}">
<numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0"/><numFmt numFmtId="166" formatCode="[m]:ss"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF5B6470"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF101418"/></patternFill></fill></fills>
<borders count="2"><border/><border><left/><right/><top/><bottom style="thin"><color rgb="FFE3E6EA"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="9"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" fontId="2" applyFont="1"/>
<xf xfId="0" fontId="3" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf xfId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
${[164, 18, 165, 166].map((n) => `<xf xfId="0" numFmtId="${n}" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>`).join("")}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const celdaTexto = (ref, s, estilo) => `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${xml(s)}</t></is></c>`;
// Excel cuenta los días desde 1900 y las horas como fracción de día.
const NUMERO = {
  fecha: (v) => Date.parse(`${v}T00:00:00Z`) / 864e5 + 25569,
  hora: (v) => { const [h, m] = v.split(":").map(Number); return (h * 60 + m) / 1440; },
  dinero: Number,
  duracion: (segundos) => segundos / 86400,
};
function celda(ref, valor, tipo) {
  if (valor == null || valor === "") return `<c r="${ref}" s="${ESTILO[tipo]}"/>`;
  return tipo === "texto" ? celdaTexto(ref, valor, ESTILO.texto) : `<c r="${ref}" s="${ESTILO[tipo]}"><v>${NUMERO[tipo](valor)}</v></c>`;
}

function hojaXml({ titulo, nota, columnas, filas }) {
  const ultima = letra(columnas.length - 1), fin = 4 + filas.length;
  return `${CABEZA}<worksheet xmlns="${HOJA}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A5" sqref="A5"/></sheetView></sheetViews>
<cols>${columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.ancho}" customWidth="1"/>`).join("")}</cols>
<sheetData><row r="1" ht="24" customHeight="1">${celdaTexto("A1", titulo, ESTILO.titulo)}</row><row r="2">${celdaTexto("A2", nota, ESTILO.nota)}</row>
<row r="4" ht="22" customHeight="1">${columnas.map((c, i) => celdaTexto(`${letra(i)}4`, c.titulo, ESTILO.encabezado)).join("")}</row>
${filas.map((f, n) => `<row r="${n + 5}">${columnas.map((c, i) => celda(`${letra(i)}${n + 5}`, f[i], c.tipo ?? "texto")).join("")}</row>`).join("\n")}</sheetData>
<autoFilter ref="A4:${ultima}${fin}"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/>
<ignoredErrors><ignoredError sqref="A5:${ultima}${Math.max(fin, 5)}" numberStoredAsText="1"/></ignoredErrors></worksheet>`;
}

// hojas: [{ nombre, titulo, nota, columnas: [{ titulo, ancho, tipo }], filas: [[…]] }]
export function crearLibro(hojas) {
  const TIPO = "application/vnd.openxmlformats-officedocument.spreadsheetml", PAQUETE = `${NS}/package/2006`;
  const partes = {
    "[Content_Types].xml": `${CABEZA}<Types xmlns="${PAQUETE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TIPO}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${TIPO}.styles+xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${TIPO}.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `${CABEZA}<Relationships xmlns="${PAQUETE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${CABEZA}<workbook xmlns="${HOJA}" xmlns:r="${REL}"><sheets>${hojas.map((h, i) => `<sheet name="${xml(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${CABEZA}<Relationships xmlns="${PAQUETE}/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${hojas.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": ESTILOS,
    ...Object.fromEntries(hojas.map((h, i) => [`xl/worksheets/sheet${i + 1}.xml`, hojaXml(h)])),
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(partes).map(([ruta, s]) => [ruta, strToU8(s)]))));
}
