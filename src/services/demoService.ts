import { generateDemoImage } from '@/lib/demoArt';
import { adminApi } from './adminApi';
import { matchParticipantByFilename, uploadPhoto } from './photoService';

/** Siembra un evento DEMO con participantes, familias, fotografías ficticias y sesiones simuladas. */
export async function seedDemoEvent(eventId: string, count: number, onProgress: (msg: string) => void) {
  onProgress('Creando participantes y familias ficticias…');
  await adminApi.seedDemo(eventId, count);
  const participants = await adminApi.listParticipants(eventId);
  for (let i = 0; i < participants.length; i++) {
    onProgress(`Generando y cargando fotografías de demostración (${i + 1}/${participants.length})…`);
    const file = await generateDemoImage(i);
    const res = await uploadPhoto(eventId, file, matchParticipantByFilename(file.name, participants));
    if (res.status === 'error') throw new Error(res.message);
  }
  onProgress('Conectando familias simuladas…');
  await adminApi.demoActivateAll(eventId);
}
