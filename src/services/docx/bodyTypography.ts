/** Set the selected body font in the inherited Word defaults. */
export function applyDocxBodyDefaults(stylesXml: string, fontName: string, fontSize: string): string {
  const sizes: Record<string, number> = { '10pt': 20, '11pt': 22, '12pt': 24 };
  const size = sizes[fontSize] ?? 24;
  const defaults = '<w:docDefaults>'
    + '<w:rPrDefault><w:rPr>'
    + `<w:rFonts w:ascii="${fontName}" w:eastAsia="${fontName}" w:hAnsi="${fontName}" w:cs="${fontName}"/>`
    + `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`
    + '<w:lang w:val="en-US" w:eastAsia="zh-CN" w:bidi="ar-SA"/>'
    + '</w:rPr></w:rPrDefault>'
    + '<w:pPrDefault><w:pPr>'
    + '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/>'
    + '</w:pPr></w:pPrDefault>'
    + '</w:docDefaults>';

  return stylesXml.replace(/<w:docDefaults>[\s\S]*?<\/w:docDefaults>/, defaults);
}
