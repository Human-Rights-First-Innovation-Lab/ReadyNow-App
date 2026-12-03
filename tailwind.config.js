const readyTheme = require("./theme/tokens.json");

/** @type {import('tailwindcss').Config} */
module.exports = {
  // NOTE: Update this to include the paths to all of your component files.
  content: ["./app/**/*.{js,jsx,ts,tsx}", "./components/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: { ready: readyTheme.colors },
      fontFamily: {
        ready: ["ReadyRobotoRegular"],
        "ready-medium": ["ReadyRobotoMedium"],
        "ready-bold": ["ReadyRobotoBold"],
        "ready-heading": ["ReadyInterBold"],
      },
      minHeight: {
        "ready-touch": `${readyTheme.spacing.touch}px`,
        "ready-button": `${readyTheme.spacing.button}px`,
      },
      minWidth: { "ready-touch": `${readyTheme.spacing.touch}px` },
      spacing: Object.fromEntries(
        Object.entries(readyTheme.spacing).map(([name, value]) => [
          `ready-${name}`,
          `${value}px`,
        ])
      ),
      borderRadius: Object.fromEntries(
        Object.entries(readyTheme.radius).map(([name, value]) => [
          `ready-${name}`,
          `${value}px`,
        ])
      ),
      fontSize: Object.fromEntries(
        Object.entries(readyTheme.typography).map(([name, value]) => [
          `ready-${name}`,
          [`${value.size}px`, { lineHeight: `${value.lineHeight}px` }],
        ])
      ),
    },
  },
  plugins: [],
};
