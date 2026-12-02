(function () {
  try {
    var theme = localStorage.getItem("np.theme");
    if (theme === "light" || theme === "lapis") {
      document.documentElement.setAttribute("data-theme", theme);
    }
    var locale = localStorage.getItem("np.locale");
    if (locale === "en") {
      document.documentElement.lang = "en";
      document.documentElement.dir = "ltr";
    } else {
      document.documentElement.lang = "fa";
      document.documentElement.dir = "rtl";
    }
  } catch (e) {
    /* localStorage can be unavailable in hardened browsers. */
  }
})();
