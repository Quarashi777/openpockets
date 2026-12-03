// Safari on iOS sets navigator.standalone when the page was opened from the home screen; it is not in the DOM types.
interface Navigator {
  standalone?: boolean;
}
