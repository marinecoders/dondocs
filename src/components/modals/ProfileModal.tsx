import { SigningCapacityField } from '@/components/editor/SigningCapacityField';
import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { X, Building2, BookOpen, Upload, FileImage } from 'lucide-react';
import { FILE_LIMITS } from '@/lib/constants';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { IconTip } from '@/components/ui/icon-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitLookupModal } from '@/components/modals/UnitLookupModal';
import { SSICLookupModal } from '@/components/modals/SSICLookupModal';
import { useUIStore } from '@/stores/uiStore';
import { showAppAlert } from '@/stores/alertStore';
import { useProfileStore } from '@/stores/profileStore';
import { useDocumentStore, getSerializedSession } from '@/stores/documentStore';
import { useDocumentsStore, profileFormPatch, captureDocumentTarget } from '@/stores/documentsStore';
import { SessionChanges } from '@/components/SessionChanges';
import type { Profile, SignatureImage } from '@/types/document';
import type { UnitInfo } from '@/data/unitDirectory';
import { ALL_SERVICE_RANKS, formatRank } from '@/data/ranks';
import { canonicalizeUnitAddress } from '@/lib/unitAddress';
import { loadSignatureAsPngBase64 } from '@/lib/signatureImage';
import { isImageFile, rejectedFilesMessage } from '@/lib/fileFilter';
import { formatFileSize } from '@/lib/utils';

// Convert base64 to data URL for display
function base64ToDataUrl(base64: string, mimeType: string): string {
  return `data:${mimeType};base64,${base64}`;
}

// Check if a rank value is a standard military rank
function isStandardMilitaryRank(rank: string): boolean {
  if (!rank) return true; // Empty is considered standard (will show dropdown)
  for (const service of ALL_SERVICE_RANKS) {
    for (const category of service.categories) {
      for (const r of category.ranks) {
        if (formatRank(r.abbrev, service.suffix) === rank) {
          return true;
        }
      }
    }
  }
  return false;
}

const EMPTY_PROFILE: Profile = {
  department: 'usmc',
  unitLine1: '',
  unitLine2: '',
  unitAddress: '',
  ssic: '',
  from: '',
  sigFirst: '',
  sigMiddle: '',
  sigLast: '',
  sigRank: '',
  sigTitle: '',
  acting: false,
  actingTitle: '',
  byDirection: false,
  byDirectionAuthority: '',
  cuiControlledBy: '',
  pocEmail: '',
  signatureImage: undefined,
};

const profileDepartments = {
  usmc: 'United States Marine Corps',
  navy: 'Department of the Navy',
  dod: 'Department of Defense',
  dow: 'Department of War',
} as const;

export function ProfileModal() {
  // Individual selectors so the modal only re-renders on its own flag changing.
  const profileModalOpen = useUIStore((s) => s.profileModalOpen);
  const setProfileModalOpen = useUIStore((s) => s.setProfileModalOpen);
  const { profiles, addProfile, updateProfile, selectProfile } = useProfileStore();
  const editName = useUIStore((s) => s.profileEditName);
  const { formData } = useDocumentStore();

  const profileId = useId();
  const fieldId = (name: string) => `profile-${profileId}-${name}`;
  const [profileName, setProfileName] = useState('');
  const [applyToDocument, setApplyToDocument] = useState(false);
  const [formState, setFormState] = useState<Profile>(EMPTY_PROFILE);
  const department = formState.department || 'usmc';
  const savedDepartment = !Object.hasOwn(profileDepartments, department)
    ? department === 'dla' ? 'Defense Logistics Agency' : `Saved service (${department})`
    : null;
  const [showDiscardDialog, setShowDiscardDialog] = useState(false);
  const [showUnitLookup, setShowUnitLookup] = useState(false);
  const [showSSICLookup, setShowSSICLookup] = useState(false);
  const [useCustomRank, setUseCustomRank] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Store initial state to compare for changes
  const initialStateRef = useRef<{ name: string; profile: Profile }>({ name: '', profile: EMPTY_PROFILE });

  const isEditing = !!(editName && profiles[editName]);

  // Check if there are unsaved changes
  const hasUnsavedChanges = useCallback(() => {
    const initial = initialStateRef.current;

    // Check profile name (only for new profiles)
    if (!isEditing && profileName !== initial.name) {
      return true;
    }

    // Check each field in formState
    const profileKeys = Object.keys(EMPTY_PROFILE) as (keyof Profile)[];
    for (const key of profileKeys) {
      const currentVal = formState[key];
      const initialVal = initial.profile[key];

      // Handle boolean comparison
      if (typeof currentVal === 'boolean' || typeof initialVal === 'boolean') {
        if (Boolean(currentVal) !== Boolean(initialVal)) {
          return true;
        }
      } else {
        // String comparison
        if ((currentVal || '') !== (initialVal || '')) {
          return true;
        }
      }
    }

    return false;
  }, [formState, profileName, isEditing]);

  // Populate the form when the modal opens, not on every formData change. A key
  // reset would remount the dialog and drop the Radix open transition.
  useEffect(() => {
    if (profileModalOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setApplyToDocument(false);
      if (isEditing && editName) {
        const profile = profiles[editName];
        setProfileName(editName);
        setFormState({ ...EMPTY_PROFILE, ...profile });
        initialStateRef.current = { name: editName, profile: { ...EMPTY_PROFILE, ...profile } };
        // Detect if profile has a custom rank
        setUseCustomRank(!isStandardMilitaryRank(profile.sigRank || ''));
      } else {
        // Creating new - use current form data as defaults
        const newProfile: Profile = {
          department: formData.department || 'usmc',
          unitLine1: formData.unitLine1 || '',
          unitLine2: formData.unitLine2 || '',
          unitAddress: formData.unitAddress || '',
          ssic: formData.ssic || '',
          from: formData.from || '',
          sigFirst: formData.sigFirst || '',
          sigMiddle: formData.sigMiddle || '',
          sigLast: formData.sigLast || '',
          sigRank: formData.sigRank || '',
          sigTitle: formData.sigTitle || '',
          acting: formData.acting || false,
          actingTitle: formData.actingTitle || '',
          byTitle: formData.byTitle || false,
          byDirection: formData.byDirection || false,
          byDirectionAuthority: formData.byDirectionAuthority || '',
          cuiControlledBy: formData.cuiControlledBy || '',
          pocEmail: formData.pocEmail || '',
          signatureImage: formData.signatureImage,
        };
        setProfileName('');
        setFormState(newProfile);
        initialStateRef.current = { name: '', profile: { ...newProfile } };
        // Detect if current form has a custom rank
        setUseCustomRank(!isStandardMilitaryRank(formData.sigRank || ''));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileModalOpen]);

  const [saving, setSaving] = useState(false);
  const isCorrespondence = useDocumentStore((s) => s.documentCategory === 'correspondence');
  const currentSession = getSerializedSession();
  const proposedTarget = captureDocumentTarget();
  const proposedSession = { ...currentSession, formData: { ...currentSession.formData, ...profileFormPatch(formState) } };

  const handleSave = async () => {
    if (!profileName.trim()) {
      showAppAlert({ title: 'Name required', message: 'Please enter a profile name.' });
      return;
    }

    const trimmedName = profileName.trim();
    if (!isEditing && Object.hasOwn(profiles, trimmedName)) {
      showAppAlert({ title: 'Name already used', message: 'Choose a different name, or edit the existing profile.' });
      return;
    }

    // The persist write throws if localStorage is full; zustand has already
    // applied the in-memory change, so warn the user rather than crash silently.
    setSaving(true);
    try {
      if (applyToDocument && isCorrespondence) {
        const ok = await useDocumentsStore.getState().restoreSnapshot(proposedSession, proposedTarget);
        if (ok !== 'applied' && ok !== 'unchanged') throw new Error(ok === 'stale' ? 'The document changed. Review the profile before applying it again.' : 'Could not save a recovery version. Your document has not changed.');
      }
      if (isEditing && editName) {
        updateProfile(editName, formState);
      } else {
        addProfile(trimmedName, formState);
        selectProfile(trimmedName);
      }
    } catch (err) {
      console.error('Failed to save profile (storage may be full)', err);
      showAppAlert({
        title: "Couldn't save this profile",
        message:
          err instanceof Error ? err.message : 'Check browser storage and try again.',
      });
      return; // keep the modal open so the user can adjust and retry
    } finally { setSaving(false); }

    setProfileModalOpen(false);
  };

  const handleClose = useCallback(() => {
    if (saving) return;
    if (hasUnsavedChanges()) {
      setShowDiscardDialog(true);
    } else {
      setProfileModalOpen(false);
    }
  }, [hasUnsavedChanges, setProfileModalOpen, saving]);

  const handleDiscardConfirm = () => {
    setShowDiscardDialog(false);
    setProfileModalOpen(false);
  };

  const updateField = (field: keyof Profile, value: string | boolean | SignatureImage | undefined) => {
    setFormState((prev) => ({ ...prev, [field]: value }));
  };

  // Generate preview URL from base64 signature. No manual useMemo: the React
  // Compiler memoizes this derivation automatically, and a hand-written memo
  // here trips react-hooks/preserve-manual-memoization.
  const signaturePreviewUrl = formState.signatureImage?.data
    ? base64ToDataUrl(formState.signatureImage.data, 'image/png')
    : null;

  // Handle signature image upload
  const handleSignatureUpload = useCallback(async (file: File) => {
    if (!isImageFile(file)) {
      showAppAlert({ title: 'Image files only', message: rejectedFilesMessage([file], 'image') });
      return;
    }
    // Signatures are stored base64 in localStorage; cap the size so they can't fill it.
    if (file.size > FILE_LIMITS.MAX_SIGNATURE_SIZE_MB * 1024 * 1024) {
      showAppAlert({
        title: 'Image too large',
        message: `That signature image is too large (max ${FILE_LIMITS.MAX_SIGNATURE_SIZE_MB} MB). Please use a smaller file.`,
      });
      return;
    }

    let base64: string;
    try {
      base64 = await loadSignatureAsPngBase64(file);
    } catch (err) {
      showAppAlert({
        title: "Couldn't read that image",
        message: err instanceof Error ? err.message : 'Please try a different file.',
      });
      return;
    }

    const signatureImage: SignatureImage = {
      name: file.name,
      size: file.size,
      data: base64,
    };

    updateField('signatureImage', signatureImage);
  }, []);

  // Handle file input change for signature
  const handleSignatureFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleSignatureUpload(file);
    }
    e.target.value = '';
  }, [handleSignatureUpload]);

  // Handle drag and drop for signature
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    // `dragleave` fires when crossing the drop zone's own children too; only
    // clear the active tint when the pointer truly leaves, to avoid flicker.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    // Hand any dropped file to the uploader; it validates the type and surfaces
    // an error for non-images instead of the drop silently doing nothing.
    const file = e.dataTransfer.files[0];
    if (file) {
      handleSignatureUpload(file);
    }
  }, [handleSignatureUpload]);

  // Remove signature image
  const handleRemoveSignature = useCallback(() => {
    updateField('signatureImage', undefined);
  }, []);

  const handleUnitSelect = (unit: UnitInfo) => {
    // Canonicalize the address so the saved profile uses the
    // SECNAV-correct format. Same fix as LetterheadSection.
    const canonicalAddress = canonicalizeUnitAddress(
      unit.address.replace(/\n/g, ', ')
    );
    setFormState((prev) => ({
      ...prev,
      unitLine1: unit.name.toUpperCase(),
      unitLine2: unit.parentUnit?.toUpperCase() || '',
      unitAddress: canonicalAddress,
    }));
  };

  return (
    <>
      <Dialog open={profileModalOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
        <DialogContent
          className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden"
          showCloseButton={false}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            document.getElementById(fieldId(isEditing ? 'unitLine1' : 'profileName'))?.focus();
          }}
        >
          {/* Sticky Header */}
          <DialogHeader className="bg-background px-6 py-4 border-b shrink-0">
            <div className="flex items-center justify-between">
              <DialogTitle>
                {isEditing ? 'Edit Profile' : 'Create New Profile'}
              </DialogTitle>
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-md text-muted-foreground opacity-70 hover:bg-muted hover:opacity-100"
                onClick={handleClose}
              >
                <X className="h-4 w-4" />
                <span className="sr-only">Close</span>
              </Button>
            </div>
            <DialogDescription>{isEditing ? 'Update saved letterhead and sender details.' : 'Save letterhead and sender details as your default for new correspondence.'}</DialogDescription>
          </DialogHeader>

          {/* Scrollable Content */}
          <div className="flex-1 overflow-y-auto min-h-0">
            <div className="space-y-4 px-6 py-4">
              <div data-tour="profile-name" className="space-y-2">
                <Label htmlFor={fieldId('profileName')}>Profile Name</Label>
                <Input
                  id={fieldId('profileName')}
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  placeholder="e.g., My Command"
                  disabled={isEditing}
                />
              </div>

              <div data-tour="profile-letterhead" className="border-t pt-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-medium">Letterhead Information</h3>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowUnitLookup(true)}
                  >
                    <Building2 className="h-4 w-4 mr-2" />
                    Browse Units
                  </Button>
                </div>
                <div className="space-y-3">
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('department')}>Department / Service</Label>
                    <Select
                      value={department}
                      onValueChange={(v) => updateField('department', v)}
                    >
                      <SelectTrigger id={fieldId('department')} className="max-w-full [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:min-w-0 [&_[data-slot=select-value]]:truncate"
                        title={savedDepartment ?? undefined}>
                        <SelectValue>{savedDepartment ?? undefined}</SelectValue>
                      </SelectTrigger>
                      <SelectContent position="popper" align="start" className="max-w-[var(--radix-select-content-available-width)]">
                        {Object.entries(profileDepartments).map(([value, label]) =>
                          <SelectItem key={value} value={value}>{label}</SelectItem>
                        )}
                        {savedDepartment && <SelectItem value={department}>
                          <span className="min-w-0 whitespace-normal wrap-anywhere">{savedDepartment}</span>
                        </SelectItem>}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('unitLine1')}>Command Line 1</Label>
                    <Input
                      id={fieldId('unitLine1')}
                      value={formState.unitLine1}
                      onChange={(e) => updateField('unitLine1', e.target.value)}
                      placeholder="1ST BATTALION, 6TH MARINES"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('unitLine2')}>Command Line 2</Label>
                    <Input
                      id={fieldId('unitLine2')}
                      value={formState.unitLine2}
                      onChange={(e) => updateField('unitLine2', e.target.value)}
                      placeholder="6TH MARINE REGIMENT"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('unitAddress')}>Address</Label>
                    <Input
                      id={fieldId('unitAddress')}
                      value={formState.unitAddress}
                      onChange={(e) => updateField('unitAddress', e.target.value)}
                      placeholder="PSC BOX 20123, CAMP LEJEUNE, NC 28542"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t pt-4">
                <h3 className="text-sm font-medium mb-3">Default Document Info</h3>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('ssic')}>Default SSIC</Label>
                    <div className="flex gap-2">
                      <Input
                        id={fieldId('ssic')}
                        value={formState.ssic}
                        onChange={(e) => updateField('ssic', e.target.value)}
                        placeholder="5216"
                        className="flex-1"
                      />
                      <IconTip label="Browse SSIC codes">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => setShowSSICLookup(true)}
                        >
                          <BookOpen className="h-4 w-4" />
                        </Button>
                      </IconTip>
                    </div>
                  </div>
                  <div className="space-y-2 col-span-2">
                    <Label htmlFor={fieldId('from')}>Default From</Label>
                    <Input
                      id={fieldId('from')}
                      value={formState.from}
                      onChange={(e) => updateField('from', e.target.value)}
                      placeholder="Commanding Officer, 1st Battalion, 6th Marines"
                    />
                  </div>
                </div>
              </div>

              <div data-tour="profile-signature" className="border-t pt-4">
                <h3 className="text-sm font-medium mb-3">Signature Block</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('sigFirst')}>First Name</Label>
                    <Input
                      id={fieldId('sigFirst')}
                      value={formState.sigFirst}
                      onChange={(e) => updateField('sigFirst', e.target.value)}
                      placeholder="John"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('sigMiddle')}>Middle</Label>
                    <Input
                      id={fieldId('sigMiddle')}
                      value={formState.sigMiddle}
                      onChange={(e) => updateField('sigMiddle', e.target.value)}
                      placeholder="Q."
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('sigLast')}>Last Name</Label>
                    <Input
                      id={fieldId('sigLast')}
                      value={formState.sigLast}
                      onChange={(e) => updateField('sigLast', e.target.value)}
                      placeholder="SMITH"
                    />
                  </div>
                </div>
                <div className="space-y-2 mt-3">
                  <div className="flex items-center gap-2 mb-2">
                    <Button
                      type="button"
                      variant={!useCustomRank ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => {
                        if (useCustomRank) {
                          setUseCustomRank(false);
                          updateField('sigRank', '');
                        }
                      }}
                    >
                      Military
                    </Button>
                    <Button
                      type="button"
                      variant={useCustomRank ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => {
                        if (!useCustomRank) {
                          setUseCustomRank(true);
                          updateField('sigRank', '');
                        }
                      }}
                    >
                      Civilian / Other
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label htmlFor={fieldId('sigRank')}>Rank / Title</Label>
                      {useCustomRank ? (
                        <Input
                          id={fieldId('sigRank')}
                          value={formState.sigRank || ''}
                          onChange={(e) => updateField('sigRank', e.target.value)}
                          placeholder="e.g., Mr., Ms., Dr., Contractor"
                        />
                      ) : (
                        <Select
                          value={formState.sigRank || ''}
                        onValueChange={(v) => updateField('sigRank', v)}
                      >
                        <SelectTrigger id={fieldId('sigRank')}>
                          <SelectValue placeholder="Select rank…" />
                        </SelectTrigger>
                        <SelectContent className="max-h-[300px]">
                          {ALL_SERVICE_RANKS.map((service) => (
                            <SelectGroup key={service.suffix}>
                              <SelectLabel className="font-bold text-primary">
                                {service.service}
                              </SelectLabel>
                              {service.categories.map((category) => (
                                <SelectGroup key={`${service.suffix}-${category.name}`}>
                                  <SelectLabel className="text-muted-foreground pl-2">
                                    {category.name}
                                  </SelectLabel>
                                  {category.ranks.map((rank) => (
                                    <SelectItem
                                      key={`${service.suffix}-${rank.abbrev}`}
                                      value={formatRank(rank.abbrev, service.suffix)}
                                    >
                                      <span className="flex items-center gap-2">
                                        <span className="font-mono text-xs text-muted-foreground w-10">
                                          {rank.grade}
                                        </span>
                                        <span>{rank.abbrev}</span>
                                        <span className="text-muted-foreground">- {rank.title}</span>
                                      </span>
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              ))}
                            </SelectGroup>
                          ))}
                        </SelectContent>
                      </Select>
                      )}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor={fieldId('sigTitle')}>Position</Label>
                      <Input
                        id={fieldId('sigTitle')}
                        value={formState.sigTitle}
                        onChange={(e) => updateField('sigTitle', e.target.value)}
                        placeholder="Commanding Officer"
                      />
                    </div>
                  </div>
                </div>

                {/* Signing capacity */}
                <div className="space-y-3 mt-4">
                  <SigningCapacityField id={fieldId('signingCapacity')} value={formState}
                    onChange={(patch) => setFormState((current) => ({ ...current, ...patch }))}
                    showActingTitle />
                </div>

                {/* Signature Image Upload */}
                <div className="space-y-2 mt-4">
                  <Label>Signature Image (Optional)</Label>
                  <p className="text-xs text-muted-foreground">
                    Upload a PNG image of your signature to appear above the typed name.
                  </p>

                  {formState.signatureImage ? (
                    <div className="space-y-2">
                      <div className="relative border rounded-lg p-4 bg-secondary/30">
                        <img
                          src={signaturePreviewUrl || ''}
                          alt="Signature preview"
                          className="max-h-16 mx-auto"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={handleRemoveSignature}
                          className="absolute top-2 right-2 h-6 w-6"
                          title="Remove signature"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <FileImage className="h-3 w-3" />
                        <span>{formState.signatureImage.name}</span>
                        <span>({formatFileSize(formState.signatureImage.size)})</span>
                      </div>
                    </div>
                  ) : (
                    <label
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      className={`focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 flex flex-col items-center justify-center gap-2 p-4 border-2 border-dashed rounded-lg cursor-pointer transition-colors ${
                        isDragging
                          ? 'border-primary bg-primary/10'
                          : 'border-muted-foreground/25 hover:border-primary/50 hover:bg-secondary/30'
                      }`}
                    >
                      <Upload className="h-5 w-5 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">
                        Drag & drop or click to upload
                      </span>
                      <input
                        type="file" aria-label="Upload profile signature image"
                        accept="image/png,image/jpeg,image/gif"
                        onChange={handleSignatureFileChange}
                        className="sr-only"
                      />
                    </label>
                  )}
                </div>
              </div>

              <div className="border-t pt-4">
                <h3 className="text-sm font-medium mb-3">CUI Information</h3>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('cuiControlledBy')}>Controlled By</Label>
                    <Input
                      id={fieldId('cuiControlledBy')}
                      value={formState.cuiControlledBy || ''}
                      onChange={(e) => updateField('cuiControlledBy', e.target.value)}
                      placeholder="DoD"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={fieldId('pocEmail')}>POC Email</Label>
                    <Input
                      id={fieldId('pocEmail')}
                      type="email"
                      value={formState.pocEmail || ''}
                      onChange={(e) => updateField('pocEmail', e.target.value)}
                      placeholder="john.smith@usmc.mil"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="px-6 py-3 border-t space-y-2">
            {isCorrespondence ? <label className="flex items-center gap-2 text-sm"><Checkbox checked={applyToDocument} onCheckedChange={(checked) => setApplyToDocument(checked === true)} />Also apply to the current document</label> : <p className="text-sm text-muted-foreground">Save this profile for use in documents. The current form is unchanged.</p>}
            {applyToDocument && isCorrespondence && <details><summary className="cursor-pointer text-sm">Review document changes</summary><div className="max-h-48 overflow-y-auto mt-2"><SessionChanges before={currentSession} after={proposedSession} /></div></details>}
          </div>
          {/* Sticky Footer */}
          <DialogFooter className="bg-background px-6 py-4 border-t shrink-0">
            <Button variant="outline" onClick={handleClose}>
              Cancel
            </Button>
            <Button data-tour="profile-save" disabled={saving} onClick={() => void handleSave()}>
              {saving ? 'Saving…' : applyToDocument && isCorrespondence ? 'Save and apply' : 'Save profile'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={showDiscardDialog} onOpenChange={setShowDiscardDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to this profile. Are you sure you want to close without saving?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continue Editing</AlertDialogCancel>
            <AlertDialogAction onClick={handleDiscardConfirm} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Discard Changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <UnitLookupModal
        open={showUnitLookup}
        onOpenChange={setShowUnitLookup}
        onSelect={handleUnitSelect}
      />

      <SSICLookupModal
        open={showSSICLookup}
        onOpenChange={setShowSSICLookup}
        onSelect={(code) => updateField('ssic', code)}
      />
    </>
  );
}
