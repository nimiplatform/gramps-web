export type Gender = 'M' | 'F' | 'X' | 'U';

export type RelationshipType = 'Married' | 'Unmarried' | 'Civil Union' | 'Unknown';

export type EventType =
  | 'Birth'
  | 'Death'
  | 'Marriage'
  | 'Divorce'
  | 'Immigration'
  | 'Migration'
  | 'Occupation'
  | 'Census'
  | 'Military Service'
  | 'Education'
  | 'Residence'
  | 'Burial'
  | 'Custom';

export type PlaceType =
  | 'Country'
  | 'State'
  | 'County'
  | 'City'
  | 'Town'
  | 'Parish'
  | 'Village'
  | 'Address';

export type SourceConfidence = 'Very High' | 'High' | 'Normal' | 'Low' | 'Very Low';

export type NoteCategory = 'Oral History' | 'Biography' | 'Research' | 'Transcript' | 'AI Historian';

export type ChartMode = 'hourglass' | 'ancestors' | 'descendants';

export type ActiveTab =
  | 'tree'
  | 'people'
  | 'families'
  | 'events'
  | 'places'
  | 'sources'
  | 'stories';

export interface Person {
  readonly id: string;
  readonly givenName: string;
  readonly surname: string;
  readonly maidenName?: string;
  readonly title?: string;
  readonly suffix?: string;
  readonly gender: Gender;
  readonly occupation?: string;
  readonly living: boolean;
  readonly birthDate?: string;
  readonly birthPlaceId?: string;
  readonly deathDate?: string;
  readonly deathPlaceId?: string;
  readonly biography?: string;
  readonly tags: readonly string[];
  readonly citationIds: readonly string[];
  readonly noteIds: readonly string[];
}

export interface Family {
  readonly id: string;
  readonly partner1Id?: string;
  readonly partner2Id?: string;
  readonly relationshipType: RelationshipType;
  readonly marriageDate?: string;
  readonly marriagePlaceId?: string;
  readonly divorceDate?: string;
  readonly childIds: readonly string[];
  readonly noteIds: readonly string[];
}

export interface GenealogyEvent {
  readonly id: string;
  readonly type: EventType;
  readonly date: string;
  readonly placeId?: string;
  readonly personIds: readonly string[];
  readonly familyId?: string;
  readonly description: string;
  readonly citationIds: readonly string[];
}

export interface Place {
  readonly id: string;
  readonly name: string;
  readonly type: PlaceType;
  readonly parentPlaceId?: string;
  readonly country: string;
  readonly latitude?: number;
  readonly longitude?: number;
  readonly historicalNames?: readonly string[];
  readonly notes?: string;
}

export interface Source {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly repository: string;
  readonly publicationInfo: string;
  readonly callNumber?: string;
  readonly confidence: SourceConfidence;
  readonly pageOrEntry?: string;
  readonly transcript?: string;
}

export interface StoryNote {
  readonly id: string;
  readonly title: string;
  readonly category: NoteCategory;
  readonly personIds: readonly string[];
  readonly era?: string;
  readonly teller?: string;
  readonly recordedDate: string;
  readonly body: string;
  readonly aiGenerated?: boolean;
}

export interface GenealogyArchive {
  readonly schemaVersion: 1;
  readonly archiveTitle: string;
  readonly homePersonId: string;
  readonly people: readonly Person[];
  readonly families: readonly Family[];
  readonly events: readonly GenealogyEvent[];
  readonly places: readonly Place[];
  readonly sources: readonly Source[];
  readonly notes: readonly StoryNote[];
  readonly updatedAt: string;
}

export interface RelationshipResult {
  readonly label: string;
  readonly distance: number;
  readonly commonAncestorId?: string;
  readonly pathDescription: string;
}

export const GENDER_LABELS: Readonly<Record<Gender, string>> = {
  M: 'Male',
  F: 'Female',
  X: 'Non-binary / Other',
  U: 'Unknown',
};

export const EVENT_TYPES: readonly EventType[] = [
  'Birth',
  'Death',
  'Marriage',
  'Divorce',
  'Immigration',
  'Migration',
  'Occupation',
  'Census',
  'Military Service',
  'Education',
  'Residence',
  'Burial',
  'Custom',
];

export const PLACE_TYPES: readonly PlaceType[] = [
  'Country',
  'State',
  'County',
  'City',
  'Town',
  'Parish',
  'Village',
  'Address',
];

export const SOURCE_CONFIDENCES: readonly SourceConfidence[] = [
  'Very High',
  'High',
  'Normal',
  'Low',
  'Very Low',
];
