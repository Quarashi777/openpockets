function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  // The app deployment runs as the signed-in user, so the two emails match. The receipt writer deployment runs as the owner
  // and is open to anyone (src/ReceiptWriter.ts): there the visitor is anonymous or someone else (a same-domain Workspace
  // user), and no page is served, so nobody uses the app with the owner's access. The owner opening it stays the owner.
  const active = String(Session.getActiveUser().getEmail() || '');
  if (!active || active !== String(Session.getEffectiveUser().getEmail() || '')) return HtmlService.createHtmlOutput('OpenPockets receipt writer').setTitle('OpenPockets');
  const output = HtmlService.createTemplateFromFile('ui/index').evaluate()
    .setTitle('OpenPockets')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  // A rejected icon URL must not stop the app from opening.
  try {
    output.setFaviconUrl(APP_ICON_URL_);
  } catch (error) {
    console.warn('setFaviconUrl failed: ' + error);
  }
  return output;
}

function include_(filename: string): string {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
