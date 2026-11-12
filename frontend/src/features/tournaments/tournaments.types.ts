export type TournamentStatus = 'registration' | 'running' | 'finished' | 'cancelled';

/** Турнир в списке */
export interface Tournament {
  id: number;
  name: string;
  game: string;
  teamSize: number;
  maxTeams: number | null;
  entryFee: number;
  prizeFund: number;
  prizes: string;
  rules: string;
  startsAt: string;
  status: TournamentStatus;
  winnerTeamId: number | null;
  winnerName: string | null;
  cancelReason: string;
  teamsCount: number;
  feesCollected: number;
  prizesPaid: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface Team {
  id: number;
  name: string;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  players: string[];
  feePaid: number;
  status: 'active' | 'withdrawn';
  place: number | null;
  createdAt: string;
}

export interface Match {
  id: number;
  round: number;
  slot: number;
  team1Id: number | null;
  team2Id: number | null;
  score1: number | null;
  score2: number | null;
  winnerId: number | null;
  bye: boolean;
  scheduledAt: string | null;
  durationMin: number;
  stationIds: number[];
  stations: string[];
  mvp: string;
  note: string;
  finishedAt: string | null;
}

export interface Prize {
  id: number;
  teamId: number | null;
  teamName: string;
  amount: number;
  method: 'cash' | 'card';
  note: string;
  createdAt: string;
}

export interface TournamentDetail extends Tournament {
  teams: Team[];
  matches: Match[];
  prizesList: Prize[];
  rounds: number;
}
