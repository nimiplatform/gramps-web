import React, { useState } from 'react';
import { X } from 'lucide-react';
import { formatPersonName } from '../genealogy/treeMath';
import type { Gender, GenealogyArchive, Person } from '../genealogy/types';
import type { QuickLinkRelation } from './PersonInspector';

export interface PersonFormValues {
  readonly givenName: string;
  readonly surname: string;
  readonly maidenName: string;
  readonly gender: Gender;
  readonly occupation: string;
  readonly living: boolean;
  readonly birthDate: string;
  readonly birthPlaceId: string;
  readonly deathDate: string;
  readonly deathPlaceId: string;
  readonly biography: string;
}

interface PersonFormModalProps {
  readonly archive: GenealogyArchive;
  readonly editingPerson: Person | null;
  readonly quickLink?: { readonly anchorPerson: Person; readonly relation: QuickLinkRelation } | null;
  readonly onClose: () => void;
  readonly onSave: (values: PersonFormValues) => void;
}

export const PersonFormModal: React.FC<PersonFormModalProps> = ({
  archive,
  editingPerson,
  quickLink,
  onClose,
  onSave,
}) => {
  const defaultSurname =
    editingPerson?.surname
    ?? (quickLink?.relation === 'child' || quickLink?.relation === 'parent'
      ? quickLink.anchorPerson.surname
      : '');

  const [values, setValues] = useState<PersonFormValues>({
    givenName: editingPerson?.givenName ?? '',
    surname: defaultSurname,
    maidenName: editingPerson?.maidenName ?? '',
    gender: editingPerson?.gender ?? 'U',
    occupation: editingPerson?.occupation ?? '',
    living: editingPerson?.living ?? (quickLink?.relation === 'parent' ? false : true),
    birthDate: editingPerson?.birthDate ?? '',
    birthPlaceId: editingPerson?.birthPlaceId ?? '',
    deathDate: editingPerson?.deathDate ?? '',
    deathPlaceId: editingPerson?.deathPlaceId ?? '',
    biography: editingPerson?.biography ?? '',
  });

  const title = editingPerson
    ? `Edit ${formatPersonName(editingPerson)} (${editingPerson.id})`
    : quickLink
      ? `Add ${quickLink.relation[0]!.toUpperCase() + quickLink.relation.slice(1)} of ${formatPersonName(quickLink.anchorPerson)}`
      : 'Add New Person';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!values.givenName.trim() && !values.surname.trim()) return;
    onSave(values);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="gramps-card w-full max-w-lg rounded-xl"
        style={{ backgroundColor: 'var(--gramps-surface)' }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: 'var(--gramps-border)' }}
        >
          <h2 className="gramps-serif text-base font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1 hover:opacity-70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Given Name *</span>
              <input
                required
                data-testid="gramps-person-given-input"
                className="gramps-input w-full"
                placeholder="e.g. Ingrid"
                value={values.givenName}
                onChange={(e) => setValues({ ...values, givenName: e.target.value })}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Surname</span>
              <input
                data-testid="gramps-person-surname-input"
                className="gramps-input w-full"
                placeholder="e.g. Lindholm"
                value={values.surname}
                onChange={(e) => setValues({ ...values, surname: e.target.value })}
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Birth / Maiden Name</span>
              <input
                className="gramps-input w-full"
                placeholder="Optional"
                value={values.maidenName}
                onChange={(e) => setValues({ ...values, maidenName: e.target.value })}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Gender</span>
              <select
                className="gramps-input w-full"
                value={values.gender}
                onChange={(e) => setValues({ ...values, gender: e.target.value as Gender })}
              >
                <option value="F">Female</option>
                <option value="M">Male</option>
                <option value="X">Non-binary / Other</option>
                <option value="U">Unknown</option>
              </select>
            </label>
            <label className="flex items-end gap-2 pb-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={values.living}
                onChange={(e) => setValues({ ...values, living: e.target.checked })}
              />
              Living person
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium">Occupation</span>
            <input
              className="gramps-input w-full"
              placeholder="e.g. Shipwright, Botanist, Teacher"
              value={values.occupation}
              onChange={(e) => setValues({ ...values, occupation: e.target.value })}
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium">Birth Date</span>
              <input
                className="gramps-input w-full"
                placeholder="YYYY-MM-DD or ABT 1895"
                value={values.birthDate}
                onChange={(e) => setValues({ ...values, birthDate: e.target.value })}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium">Birth Place</span>
              <select
                className="gramps-input w-full"
                value={values.birthPlaceId}
                onChange={(e) => setValues({ ...values, birthPlaceId: e.target.value })}
              >
                <option value="">— Unspecified —</option>
                {archive.places.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name} ({pl.country})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {!values.living && (
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium">Death Date</span>
                <input
                  className="gramps-input w-full"
                  placeholder="YYYY-MM-DD"
                  value={values.deathDate}
                  onChange={(e) => setValues({ ...values, deathDate: e.target.value })}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium">Death Place</span>
                <select
                  className="gramps-input w-full"
                  value={values.deathPlaceId}
                  onChange={(e) => setValues({ ...values, deathPlaceId: e.target.value })}
                >
                  <option value="">— Unspecified —</option>
                  {archive.places.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name} ({pl.country})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-xs font-medium">Biographical Sketch</span>
            <textarea
              rows={3}
              className="gramps-input w-full resize-y"
              placeholder="Key life summary, migration path, or research notes..."
              value={values.biography}
              onChange={(e) => setValues({ ...values, biography: e.target.value })}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="gramps-btn-secondary rounded-lg px-4 py-1.5 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="gramps-person-save-btn"
              className="gramps-btn-primary rounded-lg px-4 py-1.5 text-xs font-semibold"
            >
              {editingPerson ? 'Save Changes' : 'Add to Tree'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
