export interface GroupBusiness {
  businessId: number;
  name: string;
  industry: string;
}

export interface GroupShareView {
  key: string;
  label: string;
  description: string;
  on: boolean;
  always: boolean;
  ready: boolean;
  /** Почему включить нельзя (несовместимый бизнес, нужна другая функция, «скоро»); null — можно */
  blocker: string | null;
}

export interface GroupView {
  id: number;
  name: string;
  businesses: GroupBusiness[];
  shares: GroupShareView[];
}

export interface GroupsView {
  groups: GroupView[];
  /** Бизнесы владельца вне групп — их можно объединить */
  candidates: GroupBusiness[];
}
