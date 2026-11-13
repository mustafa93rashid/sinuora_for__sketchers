// ==================== Email Brand Theme ====================

const EMAIL_THEME = {
  colors: {
    primary: "#122968",
    secondary: "#c8102e",
    text: "#4b5563",

    white: "#ffffff",
    heading: "#111827",
    muted: "#6b7280",

    background: "#f4f6fb",
    surface: "#ffffff",
    softSurface: "#f8fafc",

    border: "#e5e7eb",
    lightBorder: "#eef1f6",

    success: "#15803d",
    warning: "#b45309",
    danger: "#b91c1c",
  },

  typography: {
    fontFamily: "Arial, Helvetica, sans-serif",
  },

  company: {
    name: "SINUORA",
    tagline: "استوديو العمليات",

    // No logo yet - renders with no image (not a broken one) until set.
    // Use a PNG, not SVG: Gmail and several other email clients do not
    // render SVG at all. Once a logo image is hosted, point to it with:
    // logo: { url: "https://<production-domain>/email-logo.png", width: 60, alt: "Sinuora" },
    logo: null,
  },
};

module.exports = EMAIL_THEME;