import { auth } from "@/lib/auth";
import { SandboxClient } from "@/components/editor/sandbox-client";

export default async function SandboxPage() {
  const session = await auth();
  return <SandboxClient isAuthenticated={Boolean(session?.user)} />;
}
