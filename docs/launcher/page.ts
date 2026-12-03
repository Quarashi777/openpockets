if (APP_URL) {
  document.getElementById('guide')!.hidden = false;
  var link = document.getElementById('open-app') as HTMLAnchorElement;
  link.href = APP_URL;
  link.hidden = false;
} else {
  document.getElementById('not-set')!.hidden = false;
}
