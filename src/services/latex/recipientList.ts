/** SECNAV M-5216.5 ch. 7 §15 applies the same pagination to both lists. */
export function generateRecipientList(
  type: 'CopyTo' | 'Distribution',
  recipients: readonly string[],
  labels: { heading: string; forward: string; continued: string },
): string {
  const [first, ...rest] = recipients;
  const rows = rest.map(recipient => `  \\dondocsRecipientRow{${recipient}}`).join('\n');
  return `\\setHas${type}
\\newcommand{\\${type}Rows}{%
  \\dondocsRecipientList{${labels.heading}}{${labels.forward}}{${labels.continued}}{${first}}{%
${rows}
  }%
}
`;
}
