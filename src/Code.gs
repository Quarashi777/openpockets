function doGet() {
  return HtmlService.createTemplateFromFile('ui/index').evaluate()
    .setTitle('บัญชีรายรับรายจ่าย')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include_(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
