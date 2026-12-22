// A visit without a share link belongs on the main site. The server cannot decide that: requests
// omit the fragment that holds a link's secret, and browsers carry it along on a redirect.
if (location.hash === "") location.replace("https://supaterm.com/");

// Recovery lives here so it works when the page's own scripts are what did not load.
addEventListener(
  "error",
  (event) => {
    const failed = document.getElementById("boot-failed");
    if (failed && event.target instanceof HTMLScriptElement) failed.hidden = false;
  },
  true,
);
addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("#boot-reload")) location.reload();
});
