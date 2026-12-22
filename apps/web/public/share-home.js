// A visit without a share link belongs on the main site. The server cannot decide that: requests
// omit the fragment that holds a link's secret, and browsers carry it along on a redirect.
if (location.hash === "") location.replace("https://supaterm.com/");
