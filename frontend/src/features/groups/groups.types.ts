export interface GroupBusiness {
  businessId: number;
  name: string;
  industry: string;
}

export interface GroupShare {
  key: string;
  label: string;
  description: string;
  on: boolean;
  always: boolean;
  ready: boolean;
  blocker: string | null;
}

export interface Group {
  id: number;
  name: string;
  businesses: GroupBusiness[];
  shares: GroupShare[];
}

export interface GroupsView {
  groups: Group[];
  candidates: GroupBusiness[];
}
