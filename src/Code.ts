function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  // The app runs as the signed-in user (USER_ACCESSING), so the two emails match. A deployment set to run as its owner
  // (the receipt writer of v0.5 and earlier) shows no page, so nobody uses the app with the owner's access.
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
