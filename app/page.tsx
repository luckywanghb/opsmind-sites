import { ChatWorkspace } from '@/components/opsmind/ChatWorkspace';
import { requireChatGPTUser } from './chatgpt-auth';

export const dynamic = 'force-dynamic';

async function ProtectedHome() {
  await requireChatGPTUser('/');
  return <ChatWorkspace />;
}

export default function Home() {
  return <ProtectedHome />;
}
