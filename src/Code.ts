function doGet() {
  return HtmlService.createTemplateFromFile('ui/index').evaluate()
    .setTitle('OpenPockets')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include_(filename: string): string {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
