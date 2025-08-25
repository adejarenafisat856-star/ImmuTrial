;; TrialRegistry.clar
;; Core contract for registering and managing clinical trials in ImmuTrial
;; This contract handles trial registration, metadata, status updates, collaborator management,
;; phase tracking, and basic access controls for owners. It serves as the foundation for the
;; immutable ledger, ensuring all trial metadata is timestamped and tamper-proof.

;; Constants
(define-constant ERR-UNAUTHORIZED u100)
(define-constant ERR-ALREADY-REGISTERED u101)
(define-constant ERR-INVALID-ID u102)
(define-constant ERR-INVALID-STATUS u103)
(define-constant ERR-INVALID-PHASE u104)
(define-constant ERR-MAX-COLLABORATORS u105)
(define-constant ERR-INVALID-DURATION u106)
(define-constant ERR-EXPIRED u107)
(define-constant ERR-NOT-OWNER u108)
(define-constant ERR-MAX-TAGS u109)
(define-constant ERR-INVALID-METADATA u110)

(define-constant MAX_COLLABORATORS u10)
(define-constant MAX_TAGS u15)
(define-constant MAX_METADATA_LEN u1000)
(define-constant MAX_DESCRIPTION_LEN u500)
(define-constant MAX_TITLE_LEN u100)

;; Data Maps
(define-map trials
  { trial-id: (buff 32) }  ;; Unique hash-based ID for the trial (e.g., SHA-256 of protocol)
  {
    owner: principal,        ;; Sponsor or primary researcher
    timestamp: uint,         ;; Registration block height
    title: (string-utf8 100),
    description: (string-utf8 500),
    start-date: uint,
    end-date: (optional uint),
    status: (string-utf8 20),  ;; e.g., "planning", "recruiting", "active", "completed", "terminated"
    visibility: bool,          ;; Public or private
    last-updated: uint
  }
)

(define-map trial-phases
  { trial-id: (buff 32), phase: uint }  ;; Phase number (1-4 typically for clinical trials)
  {
    start-time: uint,
    end-time: (optional uint),
    objectives: (string-utf8 300),
    participant-count: uint,
    status: (string-utf8 20),  ;; e.g., "ongoing", "completed"
    notes: (string-utf8 200)
  }
)

(define-map collaborators
  { trial-id: (buff 32), collaborator: principal }
  {
    role: (string-utf8 50),    ;; e.g., "researcher", "regulator", "data-analyst"
    permissions: (list 5 (string-utf8 20)),  ;; e.g., ["submit-data", "verify", "approve"]
    added-at: uint,
    active: bool
  }
)

(define-map trial-tags
  { trial-id: (buff 32) }
  { tags: (list 15 (string-utf8 20)) }  ;; Categories like "oncology", "vaccine", "COVID-19"
)

(define-map trial-metadata-history
  { trial-id: (buff 32), version: uint }
  {
    updated-by: principal,
    timestamp: uint,
    changes: (string-utf8 500),  ;; Description of changes
    previous-hash: (optional (buff 32))
  }
)

(define-map trial-extensions
  { trial-id: (buff 32) }
  {
    extension-duration: uint,  ;; In blocks
    reason: (string-utf8 200),
    approved-by: (optional principal),
    timestamp: uint
  }
)

;; Private Functions
(define-private (is-owner (trial-id (buff 32)) (caller principal))
  (match (map-get? trials { trial-id: trial-id })
    some-trial (is-eq (get owner some-trial) caller)
    false
  )
)

(define-private (has-permission (trial-id (buff 32)) (caller principal) (perm (string-utf8 20)))
  (match (map-get? collaborators { trial-id: trial-id, collaborator: caller })
    collab (is-some (index-of? (get permissions collab) perm))
    false
  )
)

(define-private (get-collaborator-count (trial-id (buff 32)))
  (fold + (map (lambda (collab) u1) (filter (lambda (key) true) (keys collaborators { trial-id: trial-id }))) u0)
)

;; Public Functions
(define-public (register-trial 
  (trial-id (buff 32)) 
  (title (string-utf8 100)) 
  (description (string-utf8 500))
  (start-date uint)
  (status (string-utf8 20))
  (visibility bool))
  (begin
    (asserts! (> (len title) u0) (err ERR-INVALID-METADATA))
    (asserts! (<= (len title) MAX_TITLE_LEN) (err ERR-INVALID-METADATA))
    (asserts! (> (len description) u0) (err ERR-INVALID-METADATA))
    (asserts! (<= (len description) MAX_DESCRIPTION_LEN) (err ERR-INVALID-METADATA))
    (asserts! (is-none (map-get? trials { trial-id: trial-id })) (err ERR-ALREADY-REGISTERED))
    (map-set trials
      { trial-id: trial-id }
      {
        owner: tx-sender,
        timestamp: block-height,
        title: title,
        description: description,
        start-date: start-date,
        end-date: none,
        status: status,
        visibility: visibility,
        last-updated: block-height
      }
    )
    ;; Initialize metadata history with version 1
    (map-set trial-metadata-history
      { trial-id: trial-id, version: u1 }
      {
        updated-by: tx-sender,
        timestamp: block-height,
        changes: "Initial registration",
        previous-hash: none
      }
    )
    (ok true)
  )
)

(define-public (update-trial-status 
  (trial-id (buff 32)) 
  (new-status (string-utf8 20))
  (version uint))
  (let
    (
      (trial (unwrap! (map-get? trials { trial-id: trial-id }) (err ERR-INVALID-ID)))
      (caller tx-sender)
    )
    (asserts! (or (is-owner trial-id caller) (has-permission trial-id caller "update-status")) (err ERR-UNAUTHORIZED))
    (asserts! (not (is-eq new-status (get status trial))) (err ERR-INVALID-STATUS))
    (map-set trials
      { trial-id: trial-id }
      (merge trial { status: new-status, last-updated: block-height })
    )
    ;; Log history
    (map-set trial-metadata-history
      { trial-id: trial-id, version: version }
      {
        updated-by: caller,
        timestamp: block-height,
        changes: (concat "Status updated to " new-status),
        previous-hash: (some trial-id)  ;; Simplified, could hash previous state
      }
    )
    (ok true)
  )
)

(define-public (add-trial-phase 
  (trial-id (buff 32)) 
  (phase uint)
  (objectives (string-utf8 300))
  (participant-count uint)
  (status (string-utf8 20)))
  (let
    (
      (caller tx-sender)
    )
    (asserts! (is-some (map-get? trials { trial-id: trial-id })) (err ERR-INVALID-ID))
    (asserts! (or (is-owner trial-id caller) (has-permission trial-id caller "add-phase")) (err ERR-UNAUTHORIZED))
    (asserts! (is-none (map-get? trial-phases { trial-id: trial-id, phase: phase })) (err ERR-ALREADY-REGISTERED))
    (asserts! (> phase u0) (err ERR-INVALID-PHASE))
    (map-set trial-phases
      { trial-id: trial-id, phase: phase }
      {
        start-time: block-height,
        end-time: none,
        objectives: objectives,
        participant-count: participant-count,
        status: status,
        notes: ""
      }
    )
    (ok true)
  )
)

(define-public (update-trial-phase 
  (trial-id (buff 32)) 
  (phase uint)
  (new-status (string-utf8 20))
  (notes (string-utf8 200)))
  (let
    (
      (current-phase (unwrap! (map-get? trial-phases { trial-id: trial-id, phase: phase }) (err ERR-INVALID-PHASE)))
      (caller tx-sender)
    )
    (asserts! (or (is-owner trial-id caller) (has-permission trial-id caller "update-phase")) (err ERR-UNAUTHORIZED))
    (map-set trial-phases
      { trial-id: trial-id, phase: phase }
      (merge current-phase { status: new-status, notes: notes })
    )
    (ok true)
  )
)

(define-public (add-collaborator 
  (trial-id (buff 32))
  (collaborator principal)
  (role (string-utf8 50))
  (permissions (list 5 (string-utf8 20))))
  (begin
    (asserts! (is-some (map-get? trials { trial-id: trial-id })) (err ERR-INVALID-ID))
    (asserts! (is-owner trial-id tx-sender) (err ERR-NOT-OWNER))
    (asserts! (< (get-collaborator-count trial-id) MAX_COLLABORATORS) (err ERR-MAX-COLLABORATORS))
    (asserts! (is-none (map-get? collaborators { trial-id: trial-id, collaborator: collaborator })) (err ERR-ALREADY-REGISTERED))
    (map-set collaborators
      { trial-id: trial-id, collaborator: collaborator }
      {
        role: role,
        permissions: permissions,
        added-at: block-height,
        active: true
      }
    )
    (ok true)
  )
)

(define-public (remove-collaborator 
  (trial-id (buff 32))
  (collaborator principal))
  (begin
    (asserts! (is-some (map-get? trials { trial-id: trial-id })) (err ERR-INVALID-ID))
    (asserts! (is-owner trial-id tx-sender) (err ERR-NOT-OWNER))
    (match (map-get? collaborators { trial-id: trial-id, collaborator: collaborator })
      collab (map-set collaborators
               { trial-id: trial-id, collaborator: collaborator }
               (merge collab { active: false }))
      (err ERR-INVALID-ID)
    )
    (ok true)
  )
)

(define-public (add-tags 
  (trial-id (buff 32))
  (new-tags (list 15 (string-utf8 20))))
  (let
    (
      (current-tags-opt (map-get? trial-tags { trial-id: trial-id }))
      (current-tags (default-to (list) (get tags current-tags-opt)))
      (caller tx-sender)
    )
    (asserts! (is-some (map-get? trials { trial-id: trial-id })) (err ERR-INVALID-ID))
    (asserts! (or (is-owner trial-id caller) (has-permission trial-id caller "add-tags")) (err ERR-UNAUTHORIZED))
    (asserts! (<= (+ (len current-tags) (len new-tags)) MAX_TAGS) (err ERR-MAX-TAGS))
    (map-set trial-tags
      { trial-id: trial-id }
      { tags: (concat current-tags new-tags) }
    )
    (ok true)
  )
)

(define-public (extend-trial 
  (trial-id (buff 32))
  (duration uint)
  (reason (string-utf8 200)))
  (let
    (
      (trial (unwrap! (map-get? trials { trial-id: trial-id }) (err ERR-INVALID-ID)))
      (caller tx-sender)
    )
    (asserts! (or (is-owner trial-id caller) (has-permission trial-id caller "extend-trial")) (err ERR-UNAUTHORIZED))
    (asserts! (> duration u0) (err ERR-INVALID-DURATION))
    (map-set trial-extensions
      { trial-id: trial-id }
      {
        extension-duration: duration,
        reason: reason,
        approved-by: none,
        timestamp: block-height
      }
    )
    ;; Update end-date if exists
    (match (get end-date trial)
      some-end (map-set trials { trial-id: trial-id } (merge trial { end-date: (some (+ some-end duration)) }))
      none
    )
    (ok true)
  )
)

(define-public (approve-extension 
  (trial-id (buff 32))
  (approver principal))
  (let
    (
      (extension (unwrap! (map-get? trial-extensions { trial-id: trial-id }) (err ERR-INVALID-ID)))
    )
    (asserts! (has-permission trial-id tx-sender "approve-extension") (err ERR-UNAUTHORIZED))
    (asserts! (is-none (get approved-by extension)) (err ERR-ALREADY-REGISTERED))
    (map-set trial-extensions
      { trial-id: trial-id }
      (merge extension { approved-by: (some approver) })
    )
    (ok true)
  )
)

;; Read-Only Functions
(define-read-only (get-trial-details (trial-id (buff 32)))
  (map-get? trials { trial-id: trial-id })
)

(define-read-only (get-trial-phase (trial-id (buff 32)) (phase uint))
  (map-get? trial-phases { trial-id: trial-id, phase: phase })
)

(define-read-only (get-collaborator-details (trial-id (buff 32)) (collaborator principal))
  (map-get? collaborators { trial-id: trial-id, collaborator: collaborator })
)

(define-read-only (get-trial-tags (trial-id (buff 32)))
  (map-get? trial-tags { trial-id: trial-id })
)

(define-read-only (get-metadata-history (trial-id (buff 32)) (version uint))
  (map-get? trial-metadata-history { trial-id: trial-id, version: version })
)

(define-read-only (get-trial-extension (trial-id (buff 32)))
  (map-get? trial-extensions { trial-id: trial-id })
)

(define-read-only (is-trial-active (trial-id (buff 32)))
  (match (map-get? trials { trial-id: trial-id })
    trial (and (is-eq (get status trial) "active") (or (is-none (get end-date trial)) (< block-height (unwrap-panic (get end-date trial)))))
    false
  )
)

(define-read-only (verify-owner (trial-id (buff 32)) (owner principal))
  (match (map-get? trials { trial-id: trial-id })
    trial (is-eq (get owner trial) owner)
    false
  )
)