import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        crux: {
          DEFAULT: "#f97316",
          muted: "#7c2d12",
        },
      },
    },
  },
  plugins: [],
};

export default config;
