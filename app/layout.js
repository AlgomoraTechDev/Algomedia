import "./globals.css";

export const metadata = {
  title: "Algomedia",
  description: "Plan and schedule Instagram and YouTube content from Google Drive.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
