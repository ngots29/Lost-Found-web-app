import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../api/supabaseClient'

export default function ClaimItemModal({ item, onClose, onSubmitted }) {
  const dialogRef = useRef(null)
  const [description, setDescription] = useState('')
  const [identifyingDetails, setIdentifyingDetails] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    return () => { if (dialog.open) dialog.close() }
  }, [])

  function close() {
    if (!busy) dialogRef.current?.close()
  }

  async function submit(event) {
    event.preventDefault()
    const itemDescription = description.trim()
    const itemDetails = identifyingDetails.trim()
    if (itemDescription.length < 10) {
      setError('Describe the item in at least 10 characters.')
      return
    }
    if (itemDetails.length < 5) {
      setError('Enter at least 5 characters of identifying details.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const { data: claimId, error: submitError } = await supabase.rpc('submit_claim', {
        p_item: item.id,
        p_description: itemDescription,
        p_details: itemDetails
      })
      if (submitError) {
        setError(/duplicate key|unique constraint/i.test(submitError.message)
          ? 'You have already submitted a claim for this item.'
          : submitError.message)
      } else if (!claimId) {
        throw new Error('The server did not confirm the submitted claim. Check My claims before trying again.')
      } else {
        onSubmitted?.(claimId)
        setSubmitted(true)
      }
    } catch (submitError) {
      setError(`Could not submit claim: ${submitError instanceof Error ? submitError.message : String(submitError)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="card claim-modal"
      aria-labelledby="claim-modal-title"
      onClose={onClose}
      onCancel={event => { if (busy) event.preventDefault() }}
    >
      <div className="claim-modal__header">
        <h2 id="claim-modal-title">Claim {item.title}</h2>
        <button type="button" className="claim-modal__close" aria-label="Close claim form" disabled={busy} onClick={close}>
          <X size={20} />
        </button>
      </div>
      {submitted ? (
        <div role="status">
          <p>Your claim was submitted successfully. An administrator will review your ownership details.</p>
          <div className="claim-modal__actions">
            <button type="button" className="btn" onClick={close}>Close</button>
          </div>
        </div>
      ) : (
        <form noValidate onSubmit={submit}>
          <label className="lbl" htmlFor="claim-description">Describe the item you are claiming</label>
          <textarea
            id="claim-description"
            className="inp claim-modal__textarea"
            rows={5}
            required
            value={description}
            onChange={event => { setDescription(event.target.value); setError('') }}
            placeholder="Describe the item and its distinguishing features."
            aria-describedby={error ? 'claim-form-error' : undefined}
            disabled={busy}
          />
          <label className="lbl" htmlFor="claim-identifying-details">Identifying details only the owner would know</label>
          <textarea
            id="claim-identifying-details"
            className="inp claim-modal__textarea"
            rows={4}
            required
            value={identifyingDetails}
            onChange={event => { setIdentifyingDetails(event.target.value); setError('') }}
            placeholder="Add details that help verify it belongs to you."
            aria-describedby={error ? 'claim-form-error' : undefined}
            disabled={busy}
          />
          {error && <p id="claim-form-error" className="claim-modal__error" role="alert">{error}</p>}
          <div className="claim-modal__actions">
            <button type="button" className="btn-ghost" disabled={busy} onClick={close}>Cancel</button>
            <button type="submit" className="btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit Claim'}</button>
          </div>
        </form>
      )}
    </dialog>
  )
}
