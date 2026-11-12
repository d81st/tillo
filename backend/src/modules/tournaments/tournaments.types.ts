export type TournamentStatus = 'registration' | 'running' | 'finished' | 'cancelled';

export interface TournamentView {
  id: number;
  name: string;
  game: string;
  teamSize: number;
  maxTeams: number | null;
  entryFee: number;
  prizeFund: number;
  prizes: string;
  rules: string;
  startsAt: Date;
  status: TournamentStatus;
  winnerTeamId: number | null;
  winnerName: string | null;
  cancelReason: string;
  teamsCount: number;
  /** Сколько взносов принято (за вычетом возвратов) */
  feesCollected: number;
  /** Сколько выдано призами деньгами */
  prizesPaid: number;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface TeamView {
  id: number;
  name: string;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  players: string[];
  feePaid: number;
  status: 'active' | 'withdrawn';
  place: number | null;
  createdAt: Date;
}

export interface MatchView {
  id: number;
  round: number;
  slot: number;
  team1Id: number | null;
  team2Id: number | null;
  score1: number | null;
  score2: number | null;
  winnerId: number | null;
  bye: boolean;
  scheduledAt: Date | null;
  durationMin: number;
  stationIds: number[];
  stations: string[];
  mvp: string;
  note: string;
  finishedAt: Date | null;
}

export interface PrizeView {
  id: number;
  teamId: number | null;
  teamName: string;
  amount: number;
  method: 'cash' | 'card';
  note: string;
  createdAt: Date;
}

export interface TournamentDetail extends TournamentView {
  teams: TeamView[];
  matches: MatchView[];
  prizesList: PrizeView[];
  rounds: number;
}
