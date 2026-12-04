import bcrypt from 'bcryptjs';
import { appUrl, emailConfigured, emailLayout, newEmailToken, sendEmail } from './mailer.js';

// Inviti degli atleti: account creato dal coach, attivato dall'atleta con il link
export const INVITE_DAYS = 30;

// account creato dal coach e non ancora attivato dall'atleta
export const invitePending = (row) => !!row?.invito_token_hash && !row?.invito_accettato_at;

// password segreta casuale: finche' l'atleta non attiva l'account nessuno puo' entrare
export function lockedPasswordHash() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return bcrypt.hashSync([...bytes].map((b) => b.toString(16).padStart(2, '0')).join(''), 10);
}

export const inviteLink = (env, token) => `${appUrl(env)}/?invito=${token}`;

// Nuovo link (invalida il precedente) e, se l'email e' configurata, lo spedisce
export async function issueInvite(env, sql, { athlete, coach }) {
  const { token, hash } = await newEmailToken();
  await sql`
    UPDATE utenti SET invito_token_hash = ${hash}, invito_scadenza = NOW() + (${INVITE_DAYS} || ' days')::interval,
      invito_inviato_at = NOW(), invitato_da = ${coach.utenteid}
    WHERE utenteid = ${athlete.utenteid}
  `;
  const link = inviteLink(env, token);
  let emailSent = false;
  if (emailConfigured(env)) {
    const coachName = coach.nome || 'Il tuo coach';
    const text = `Ciao ${athlete.nome},\n${coachName} ti ha invitato su LPT Coach, l'app dove trovi allenamenti, schede, piani alimentari e i progressi seguiti dal tuo coach.\nApri il link, scegli la tua password e sei dentro. Poi puoi aggiungere l'app alla schermata Home del telefono.\nIl link vale ${INVITE_DAYS} giorni.`;
    try {
      const result = await sendEmail(env, {
        to: athlete.email,
        subject: `${coachName} ti ha invitato su LPT Coach`,
        text: `${text}\n${link}`,
        html: emailLayout({ title: 'Sei stato invitato su LPT Coach', text, buttonLabel: 'Attiva il mio account', buttonUrl: link, footer: 'Hai ricevuto questa email perché il tuo coach ti ha aggiunto su LPT Coach. Se non conosci il mittente puoi ignorarla.' }),
      });
      emailSent = !!result?.sent;
    } catch (error) {
      console.error('Invito non inviato:', error?.message);
    }
  }
  return { link, emailSent };
}
