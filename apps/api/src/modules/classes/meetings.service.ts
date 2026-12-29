import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JOIN_MINUTES_BEFORE } from '@coderog/contracts';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { MeetingRooms } from './meeting-rooms.service.js';
import { SessionsService } from './sessions.service.js';

const MINUTE = 60_000;
/** Lessons often run a little late. */
const MINUTES_AFTER = 30;

/**
 * The way into an online lesson. Addresses are only given out here, one lesson at a time, so
 * someone who left the class cannot keep looking them up.
 */
@Injectable()
export class MeetingsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SessionsService) private readonly sessions: SessionsService,
    @Inject(MeetingRooms) private readonly rooms: MeetingRooms,
  ) {}

  async join(auth: Auth, sessionId: string): Promise<string> {
    const { row, session, staff } = await this.sessions.forJoining(auth, sessionId);
    if (row.meetingKind === 'none') {
      throw new ProblemException(409, 'not_online', 'This class does not meet online');
    }
    if (session.status === 'cancelled') {
      throw new ProblemException(409, 'session_cancelled', 'This lesson is cancelled');
    }
    const closes = session.endsAt.getTime() + MINUTES_AFTER * MINUTE;
    // Teachers may open the room at any time, to prepare it.
    if (!staff) {
      if (Date.now() < session.startsAt.getTime() - JOIN_MINUTES_BEFORE * MINUTE) {
        throw new ProblemException(409, 'too_early', 'The meeting is not open yet');
      }
      if (Date.now() > closes) {
        throw new ProblemException(409, 'session_over', 'This lesson is over');
      }
    }
    if (row.meetingKind === 'link') return row.meetingUrl!;
    if (row.meetingKind === 'provider') return this.rooms.address(row, staff);
    return this.jitsiRoom(
      row.meetingRoom!,
      auth,
      staff,
      Math.max(closes, Date.now() + 60 * MINUTE),
    );
  }

  private jitsiRoom(room: string, auth: Auth, staff: boolean, expires: number): string {
    const url = new URL(room, `${this.config.JITSI_URL.replace(/\/$/, '')}/`);
    const { JITSI_APP_ID: id, JITSI_APP_SECRET: secret } = this.config;
    if (id && secret) {
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const content = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({
        aud: id,
        iss: id,
        sub: url.hostname,
        room,
        exp: Math.floor(expires / 1000),
        context: {
          user: {
            id: auth.userId,
            name: auth.displayName,
            affiliation: staff ? 'owner' : 'member',
          },
        },
      })}`;
      const signature = createHmac('sha256', secret).update(content).digest('base64url');
      url.searchParams.set('jwt', `${content}.${signature}`);
    }
    return url.href;
  }
}
