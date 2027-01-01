import TeamScreen from "@/app/team-screen";

export default function CompletedPage({ params }: { params: Promise<{ teamId: string }> }) {
  return <TeamScreen params={params} source="completed" />;
}
