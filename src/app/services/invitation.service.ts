import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { ServerService } from '../core/api.config';

/** An invitation still to be used. Its code is not in the list: the server does not keep it. */
export interface Invitation {
  id: string;
  note: string | null;
  createdBy?: string | null;
  createdAt: string;
  expiresAt: string;
}

/**
 * Invitations to create an account (ADMIN), each good for one — /api/v2/invitations. For a server
 * that asks for them (ThermoBox 27.1.1, `registration: "invitation"` in GET /api/v2/server).
 */
@Injectable({ providedIn: 'root' })
export class InvitationService {
  private readonly http = inject(HttpClient);
  private readonly server = inject(ServerService);

  getAll(): Observable<Invitation[]> {
    return this.http.get<Invitation[]>(this.server.url('/invitations'));
  }

  /** The only answer that holds the code. */
  create(days: number, note: string): Observable<Invitation & { code: string }> {
    return this.http.post<Invitation & { code: string }>(this.server.url('/invitations'), { days, note: note.trim() || null });
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(this.server.url(`/invitations/${encodeURIComponent(id)}`));
  }
}
