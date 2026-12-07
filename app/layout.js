import "./globals.css";

export const metadata = {
  title: "Algomedia",
  description: "Choose a video from Google Drive for Algomedia.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
