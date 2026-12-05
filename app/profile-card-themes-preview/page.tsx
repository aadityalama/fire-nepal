import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProfileCardThemeGallery } from "@/components/dashboard/ProfileCardThemeGallery";

export const metadata: Metadata = {
  title: "Profile Card Themes Preview | FIRE Nepal",
  robots: { index: false, follow: false },
};

/** Visual QA for membership profile card themes — available on Preview/dev only. */
export default function ProfileCardThemesPreviewPage() {
  if (process.env.VERCEL_ENV === "production") {
    notFound();
  }

  return <ProfileCardThemeGallery />;
}
