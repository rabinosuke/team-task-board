import TeamScreen from "@/app/team-screen";

export default function RequestsPage({ params }: { params: Promise<{ teamId: string }> }) {
  return <TeamScreen params={params} source="requests" />;
}
