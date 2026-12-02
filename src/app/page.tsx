import { LandingPage } from "@/components/landing/landing-page";
import { auth } from "@/lib/auth";

export default async function HomePage() {
  const session = await auth();
  return <LandingPage isAuthenticated={Boolean(session?.user)} userName={session?.user?.name ?? null} />;
}
