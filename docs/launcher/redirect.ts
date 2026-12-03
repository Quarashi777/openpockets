// Launched from the home screen: go straight to the app without showing the guide.
if (navigator.standalone === true && APP_URL) {
  document.documentElement.className = 'launching';
  location.replace(APP_URL);
}
