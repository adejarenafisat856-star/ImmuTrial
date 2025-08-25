import { describe, expect, it, vi, beforeEach } from "vitest";

// Interfaces for type safety
interface ClarityResponse<T> {
  ok: boolean;
  value: T | number; // number for error codes
}

interface TrialRecord {
  owner: string;
  timestamp: number;
  title: string;
  description: string;
  startDate: number;
  endDate: number | null;
  status: string;
  visibility: boolean;
  lastUpdated: number;
}

interface PhaseRecord {
  startTime: number;
  endTime: number | null;
  objectives: string;
  participantCount: number;
  status: string;
  notes: string;
}

interface CollaboratorRecord {
  role: string;
  permissions: string[];
  addedAt: number;
  active: boolean;
}

interface TagsRecord {
  tags: string[];
}

interface MetadataHistoryRecord {
  updatedBy: string;
  timestamp: number;
  changes: string;
  previousHash: string | null;
}

interface ExtensionRecord {
  extensionDuration: number;
  reason: string;
  approvedBy: string | null;
  timestamp: number;
}

interface ContractState {
  trials: Map<string, TrialRecord>; // Key: trial-id (string for simplicity)
  trialPhases: Map<string, PhaseRecord>; // Key: `${trial-id}-${phase}`
  collaborators: Map<string, CollaboratorRecord>; // Key: `${trial-id}-${collaborator}`
  trialTags: Map<string, TagsRecord>; // Key: trial-id
  trialMetadataHistory: Map<string, MetadataHistoryRecord>; // Key: `${trial-id}-${version}`
  trialExtensions: Map<string, ExtensionRecord>; // Key: trial-id
  blockHeight: number;
}

// Mock contract implementation
class TrialRegistryMock {
  private state: ContractState = {
    trials: new Map(),
    trialPhases: new Map(),
    collaborators: new Map(),
    trialTags: new Map(),
    trialMetadataHistory: new Map(),
    trialExtensions: new Map(),
    blockHeight: 1000, // Mock starting block height
  };

  private ERR_UNAUTHORIZED = 100;
  private ERR_ALREADY_REGISTERED = 101;
  private ERR_INVALID_ID = 102;
  private ERR_INVALID_STATUS = 103;
  private ERR_INVALID_PHASE = 104;
  private ERR_MAX_COLLABORATORS = 105;
  private ERR_INVALID_DURATION = 106;
  private ERR_EXPIRED = 107;
  private ERR_NOT_OWNER = 108;
  private ERR_MAX_TAGS = 109;
  private ERR_INVALID_METADATA = 110;

  private MAX_COLLABORATORS = 10;
  private MAX_TAGS = 15;
  private MAX_METADATA_LEN = 1000;
  private MAX_DESCRIPTION_LEN = 500;
  private MAX_TITLE_LEN = 100;

  // Mock block-height
  private incrementBlockHeight() {
    this.state.blockHeight += 1;
  }

  registerTrial(
    caller: string,
    trialId: string,
    title: string,
    description: string,
    startDate: number,
    status: string,
    visibility: boolean
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    if (title.length === 0 || title.length > this.MAX_TITLE_LEN) {
      return { ok: false, value: this.ERR_INVALID_METADATA };
    }
    if (description.length === 0 || description.length > this.MAX_DESCRIPTION_LEN) {
      return { ok: false, value: this.ERR_INVALID_METADATA };
    }
    if (this.state.trials.has(trialId)) {
      return { ok: false, value: this.ERR_ALREADY_REGISTERED };
    }
    this.state.trials.set(trialId, {
      owner: caller,
      timestamp: this.state.blockHeight,
      title,
      description,
      startDate,
      endDate: null,
      status,
      visibility,
      lastUpdated: this.state.blockHeight,
    });
    this.state.trialMetadataHistory.set(`${trialId}-1`, {
      updatedBy: caller,
      timestamp: this.state.blockHeight,
      changes: "Initial registration",
      previousHash: null,
    });
    return { ok: true, value: true };
  }

  updateTrialStatus(
    caller: string,
    trialId: string,
    newStatus: string,
    version: number
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    const trial = this.state.trials.get(trialId);
    if (!trial) {
      return { ok: false, value: this.ERR_INVALID_ID };
    }
    const isOwner = trial.owner === caller;
    const hasPerm = this.hasPermission(trialId, caller, "update-status");
    if (!isOwner && !hasPerm) {
      return { ok: false, value: this.ERR_UNAUTHORIZED };
    }
    if (newStatus === trial.status) {
      return { ok: false, value: this.ERR_INVALID_STATUS };
    }
    this.state.trials.set(trialId, { ...trial, status: newStatus, lastUpdated: this.state.blockHeight });
    this.state.trialMetadataHistory.set(`${trialId}-${version}`, {
      updatedBy: caller,
      timestamp: this.state.blockHeight,
      changes: `Status updated to ${newStatus}`,
      previousHash: trialId, // Simplified
    });
    return { ok: true, value: true };
  }

  addTrialPhase(
    caller: string,
    trialId: string,
    phase: number,
    objectives: string,
    participantCount: number,
    status: string
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    if (!this.state.trials.has(trialId)) {
      return { ok: false, value: this.ERR_INVALID_ID };
    }
    const isOwner = this.state.trials.get(trialId)!.owner === caller;
    const hasPerm = this.hasPermission(trialId, caller, "add-phase");
    if (!isOwner && !hasPerm) {
      return { ok: false, value: this.ERR_UNAUTHORIZED };
    }
    const phaseKey = `${trialId}-${phase}`;
    if (this.state.trialPhases.has(phaseKey)) {
      return { ok: false, value: this.ERR_ALREADY_REGISTERED };
    }
    if (phase <= 0) {
      return { ok: false, value: this.ERR_INVALID_PHASE };
    }
    this.state.trialPhases.set(phaseKey, {
      startTime: this.state.blockHeight,
      endTime: null,
      objectives,
      participantCount,
      status,
      notes: "",
    });
    return { ok: true, value: true };
  }

  updateTrialPhase(
    caller: string,
    trialId: string,
    phase: number,
    newStatus: string,
    notes: string
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    const phaseKey = `${trialId}-${phase}`;
    const currentPhase = this.state.trialPhases.get(phaseKey);
    if (!currentPhase) {
      return { ok: false, value: this.ERR_INVALID_PHASE };
    }
    const isOwner = this.state.trials.get(trialId)!.owner === caller;
    const hasPerm = this.hasPermission(trialId, caller, "update-phase");
    if (!isOwner && !hasPerm) {
      return { ok: false, value: this.ERR_UNAUTHORIZED };
    }
    this.state.trialPhases.set(phaseKey, { ...currentPhase, status: newStatus, notes });
    return { ok: true, value: true };
  }

  addCollaborator(
    caller: string,
    trialId: string,
    collaborator: string,
    role: string,
    permissions: string[]
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    if (!this.state.trials.has(trialId)) {
      return { ok: false, value: this.ERR_INVALID_ID };
    }
    if (this.state.trials.get(trialId)!.owner !== caller) {
      return { ok: false, value: this.ERR_NOT_OWNER };
    }
    if (this.getCollaboratorCount(trialId) >= this.MAX_COLLABORATORS) {
      return { ok: false, value: this.ERR_MAX_COLLABORATORS };
    }
    const collabKey = `${trialId}-${collaborator}`;
    if (this.state.collaborators.has(collabKey)) {
      return { ok: false, value: this.ERR_ALREADY_REGISTERED };
    }
    this.state.collaborators.set(collabKey, {
      role,
      permissions,
      addedAt: this.state.blockHeight,
      active: true,
    });
    return { ok: true, value: true };
  }

  removeCollaborator(
    caller: string,
    trialId: string,
    collaborator: string
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    if (!this.state.trials.has(trialId)) {
      return { ok: false, value: this.ERR_INVALID_ID };
    }
    if (this.state.trials.get(trialId)!.owner !== caller) {
      return { ok: false, value: this.ERR_NOT_OWNER };
    }
    const collabKey = `${trialId}-${collaborator}`;
    const collab = this.state.collaborators.get(collabKey);
    if (!collab) {
      return { ok: false, value: this.ERR_INVALID_ID };
    }
    this.state.collaborators.set(collabKey, { ...collab, active: false });
    return { ok: true, value: true };
  }

  addTags(
    caller: string,
    trialId: string,
    newTags: string[]
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    if (!this.state.trials.has(trialId)) {
      return { ok: false, value: this.ERR_INVALID_ID };
    }
    const isOwner = this.state.trials.get(trialId)!.owner === caller;
    const hasPerm = this.hasPermission(trialId, caller, "add-tags");
    if (!isOwner && !hasPerm) {
      return { ok: false, value: this.ERR_UNAUTHORIZED };
    }
    let currentTags = this.state.trialTags.get(trialId)?.tags ?? [];
    if (currentTags.length + newTags.length > this.MAX_TAGS) {
      return { ok: false, value: this.ERR_MAX_TAGS };
    }
    currentTags = [...currentTags, ...newTags];
    this.state.trialTags.set(trialId, { tags: currentTags });
    return { ok: true, value: true };
  }

  extendTrial(
    caller: string,
    trialId: string,
    duration: number,
    reason: string
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    const trial = this.state.trials.get(trialId);
    if (!trial) {
      return { ok: false, value: this.ERR_INVALID_ID };
    }
    const isOwner = trial.owner === caller;
    const hasPerm = this.hasPermission(trialId, caller, "extend-trial");
    if (!isOwner && !hasPerm) {
      return { ok: false, value: this.ERR_UNAUTHORIZED };
    }
    if (duration <= 0) {
      return { ok: false, value: this.ERR_INVALID_DURATION };
    }
    this.state.trialExtensions.set(trialId, {
      extensionDuration: duration,
      reason,
      approvedBy: null,
      timestamp: this.state.blockHeight,
    });
    if (trial.endDate !== null) {
      this.state.trials.set(trialId, { ...trial, endDate: trial.endDate + duration });
    }
    return { ok: true, value: true };
  }

  approveExtension(
    caller: string,
    trialId: string,
    approver: string
  ): ClarityResponse<boolean> {
    this.incrementBlockHeight();
    const extension = this.state.trialExtensions.get(trialId);
    if (!extension) {
      return { ok: false, value: this.ERR_INVALID_ID };
    }
    if (!this.hasPermission(trialId, caller, "approve-extension")) {
      return { ok: false, value: this.ERR_UNAUTHORIZED };
    }
    if (extension.approvedBy !== null) {
      return { ok: false, value: this.ERR_ALREADY_REGISTERED };
    }
    this.state.trialExtensions.set(trialId, { ...extension, approvedBy: approver });
    return { ok: true, value: true };
  }

  getTrialDetails(trialId: string): ClarityResponse<TrialRecord | null> {
    return { ok: true, value: this.state.trials.get(trialId) ?? null };
  }

  getTrialPhase(trialId: string, phase: number): ClarityResponse<PhaseRecord | null> {
    return { ok: true, value: this.state.trialPhases.get(`${trialId}-${phase}`) ?? null };
  }

  getCollaboratorDetails(trialId: string, collaborator: string): ClarityResponse<CollaboratorRecord | null> {
    return { ok: true, value: this.state.collaborators.get(`${trialId}-${collaborator}`) ?? null };
  }

  getTrialTags(trialId: string): ClarityResponse<TagsRecord | null> {
    return { ok: true, value: this.state.trialTags.get(trialId) ?? null };
  }

  getMetadataHistory(trialId: string, version: number): ClarityResponse<MetadataHistoryRecord | null> {
    return { ok: true, value: this.state.trialMetadataHistory.get(`${trialId}-${version}`) ?? null };
  }

  getTrialExtension(trialId: string): ClarityResponse<ExtensionRecord | null> {
    return { ok: true, value: this.state.trialExtensions.get(trialId) ?? null };
  }

  isTrialActive(trialId: string): ClarityResponse<boolean> {
    const trial = this.state.trials.get(trialId);
    if (!trial) {
      return { ok: true, value: false };
    }
    const isActiveStatus = trial.status === "active";
    const notExpired = trial.endDate === null || this.state.blockHeight < trial.endDate;
    return { ok: true, value: isActiveStatus && notExpired };
  }

  verifyOwner(trialId: string, owner: string): ClarityResponse<boolean> {
    const trial = this.state.trials.get(trialId);
    return { ok: true, value: !!trial && trial.owner === owner };
  }

  // Helper methods for mock
  private hasPermission(trialId: string, caller: string, perm: string): boolean {
    const collab = this.state.collaborators.get(`${trialId}-${caller}`);
    return !!collab && collab.permissions.includes(perm);
  }

  private getCollaboratorCount(trialId: string): number {
    let count = 0;
    for (const key of this.state.collaborators.keys()) {
      if (key.startsWith(`${trialId}-`)) {
        count++;
      }
    }
    return count;
  }
}

// Test setup
const accounts = {
  owner: "owner_wallet",
  collaborator: "collab_wallet",
  unauthorized: "unauth_wallet",
  approver: "approver_wallet",
};

describe("TrialRegistry Contract", () => {
  let contract: TrialRegistryMock;

  beforeEach(() => {
    contract = new TrialRegistryMock();
    vi.resetAllMocks();
  });

  it("should register a new trial successfully", () => {
    const result = contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description of test trial",
      1000,
      "planning",
      true
    );
    expect(result).toEqual({ ok: true, value: true });

    const details = contract.getTrialDetails("trial1");
    expect(details).toEqual({
      ok: true,
      value: expect.objectContaining({
        owner: accounts.owner,
        title: "Test Trial",
        description: "Description of test trial",
        status: "planning",
        visibility: true,
      }),
    });

    const history = contract.getMetadataHistory("trial1", 1);
    expect(history).toEqual({
      ok: true,
      value: expect.objectContaining({
        changes: "Initial registration",
      }),
    });
  });

  it("should prevent registration with invalid metadata", () => {
    const result = contract.registerTrial(
      accounts.owner,
      "trial1",
      "",
      "Description",
      1000,
      "planning",
      true
    );
    expect(result).toEqual({ ok: false, value: 110 });
  });

  it("should prevent duplicate trial registration", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    const duplicate = contract.registerTrial(
      accounts.owner,
      "trial1",
      "Another Trial",
      "Desc",
      1000,
      "planning",
      true
    );
    expect(duplicate).toEqual({ ok: false, value: 101 });
  });

  it("should update trial status if owner", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    const update = contract.updateTrialStatus(accounts.owner, "trial1", "active", 2);
    expect(update).toEqual({ ok: true, value: true });

    const details = contract.getTrialDetails("trial1");
    expect(details.value?.status).toBe("active");
  });

  it("should prevent status update if not authorized", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    const update = contract.updateTrialStatus(accounts.unauthorized, "trial1", "active", 2);
    expect(update).toEqual({ ok: false, value: 100 });
  });

  it("should add a trial phase if authorized", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    const addPhase = contract.addTrialPhase(
      accounts.owner,
      "trial1",
      1,
      "Test objectives",
      100,
      "ongoing"
    );
    expect(addPhase).toEqual({ ok: true, value: true });

    const phase = contract.getTrialPhase("trial1", 1);
    expect(phase).toEqual({
      ok: true,
      value: expect.objectContaining({
        objectives: "Test objectives",
        participantCount: 100,
        status: "ongoing",
      }),
    });
  });

  it("should update trial phase if authorized", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    contract.addTrialPhase(
      accounts.owner,
      "trial1",
      1,
      "Test objectives",
      100,
      "ongoing"
    );
    const updatePhase = contract.updateTrialPhase(
      accounts.owner,
      "trial1",
      1,
      "completed",
      "All good"
    );
    expect(updatePhase).toEqual({ ok: true, value: true });

    const phase = contract.getTrialPhase("trial1", 1);
    expect(phase.value?.status).toBe("completed");
    expect(phase.value?.notes).toBe("All good");
  });

  it("should add collaborator if owner", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    const addCollab = contract.addCollaborator(
      accounts.owner,
      "trial1",
      accounts.collaborator,
      "researcher",
      ["update-status", "add-phase"]
    );
    expect(addCollab).toEqual({ ok: true, value: true });

    const collab = contract.getCollaboratorDetails("trial1", accounts.collaborator);
    expect(collab).toEqual({
      ok: true,
      value: expect.objectContaining({
        role: "researcher",
        permissions: ["update-status", "add-phase"],
        active: true,
      }),
    });
  });

  it("should remove collaborator if owner", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    contract.addCollaborator(
      accounts.owner,
      "trial1",
      accounts.collaborator,
      "researcher",
      ["update-status"]
    );
    const remove = contract.removeCollaborator(accounts.owner, "trial1", accounts.collaborator);
    expect(remove).toEqual({ ok: true, value: true });

    const collab = contract.getCollaboratorDetails("trial1", accounts.collaborator);
    expect(collab.value?.active).toBe(false);
  });

  it("should add tags if authorized", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    const addTags = contract.addTags(accounts.owner, "trial1", ["oncology", "vaccine"]);
    expect(addTags).toEqual({ ok: true, value: true });

    const tags = contract.getTrialTags("trial1");
    expect(tags.value?.tags).toEqual(["oncology", "vaccine"]);
  });

  it("should extend trial if authorized", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    const extend = contract.extendTrial(accounts.owner, "trial1", 100, "Need more time");
    expect(extend).toEqual({ ok: true, value: true });

    const extension = contract.getTrialExtension("trial1");
    expect(extension).toEqual({
      ok: true,
      value: expect.objectContaining({
        extensionDuration: 100,
        reason: "Need more time",
        approvedBy: null,
      }),
    });
  });

  it("should approve extension if permitted", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    contract.addCollaborator(
      accounts.owner,
      "trial1",
      accounts.approver,
      "regulator",
      ["approve-extension"]
    );
    contract.extendTrial(accounts.owner, "trial1", 100, "Need more time");
    const approve = contract.approveExtension(accounts.approver, "trial1", accounts.approver);
    expect(approve).toEqual({ ok: true, value: true });

    const extension = contract.getTrialExtension("trial1");
    expect(extension.value?.approvedBy).toBe(accounts.approver);
  });

  it("should check if trial is active", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "active",
      true
    );
    const isActive = contract.isTrialActive("trial1");
    expect(isActive).toEqual({ ok: true, value: true });
  });

  it("should verify owner correctly", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    const verify = contract.verifyOwner("trial1", accounts.owner);
    expect(verify).toEqual({ ok: true, value: true });

    const wrong = contract.verifyOwner("trial1", accounts.unauthorized);
    expect(wrong).toEqual({ ok: true, value: false });
  });

  it("should allow collaborator with permission to update status", () => {
    contract.registerTrial(
      accounts.owner,
      "trial1",
      "Test Trial",
      "Description",
      1000,
      "planning",
      true
    );
    contract.addCollaborator(
      accounts.owner,
      "trial1",
      accounts.collaborator,
      "researcher",
      ["update-status"]
    );
    const update = contract.updateTrialStatus(accounts.collaborator, "trial1", "active", 2);
    expect(update).toEqual({ ok: true, value: true });
  });
});