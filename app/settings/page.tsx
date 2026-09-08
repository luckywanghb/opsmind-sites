import { SettingsWorkspace } from '@/components/settings/SettingsWorkspace';

import { requireChatGPTUser } from '../chatgpt-auth';

export const dynamic = 'force-dynamic';

async function ProtectedSettings() {
  await requireChatGPTUser('/settings');
  return <SettingsWorkspace />;
}

export default function SettingsPage() {
  return <ProtectedSettings />;
}

