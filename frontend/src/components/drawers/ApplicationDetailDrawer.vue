<script setup>
import { formatEmailInstant } from '../../utils/emailTime'
import { ref, watch, computed, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useUIStore } from '../../stores/uiStore'
import { useApplicationsStore } from '../../stores/applicationsStore'
import { ActionItemsAPI, ApplicationsAPI, CompaniesAPI, EventsAPI, IntakeAPI } from '../../api/endpoints'
import DateTimePicker from '../common/DateTimePicker.vue'
import InterviewReaderModal from '../modals/InterviewReaderModal.vue'
import LogActivityModal from '../modals/LogActivityModal.vue'
import PostHireModal from '../modals/PostHireModal.vue'
import MatchAnalysisModal from '../modals/MatchAnalysisModal.vue'
import CompanyLogo from '../common/CompanyLogo.vue'
import CompanyPickerDropdown from '../common/CompanyPickerDropdown.vue'
import { toLocalDatetimeString } from '../../utils/formatters'

import {
  X, Check, Edit2,
  Building2,
  ExternalLink,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  FileText,
  DollarSign,
  Banknote,
  Award,
  XCircle,
  Tag,
  MapPin,
  Sparkles,
  Layers,
  CheckSquare,
  Square,
  Plus,
  Trash2,
  Send,
  Loader2,
  SlidersHorizontal,
  BookOpen,
  Globe,
  RotateCcw,
  RefreshCw,
  Briefcase,
  Target,
  ListChecks,
  ChevronDown,
  ChevronUp,
  Mail,
  Inbox,
  Archive,
  ArchiveRestore,
  HelpCircle,
  Link as LinkIcon,
} from 'lucide-vue-next'
import { renderEmailBody } from '../../utils/emailRenderer'
import { renderChatMarkdown } from '../../utils/markdownRenderer'
import { getCurrencySymbol } from '../../utils/formatters'
import { getFitScores } from '../../utils/fitScores'

const uiStore = useUIStore()
const router = useRouter()
const appStore = useApplicationsStore()

const { detailActiveTab: activeTab } = storeToRefs(uiStore) // 'timeline' | 'job_spec' | 'actions' | 'guide'
const showDeleteConfirm = ref(false)
const isLogActivityModalOpen = ref(false)
const showRawDescription = ref(false)
const isArchiving = ref(false)
const deletingEventId = ref(null)

// Inline Timeline Note Editing State
const editingNoteEventId = ref(null)
const editingNoteText = ref('')
const isSavingNote = ref(false)

function shouldShowEventSummary(event) {
  if (!event?.email_summary) return false
  const summary = String(event.email_summary).trim()
  if (!summary) return false
  const note = String(event.raw_payload?.notes || '').trim()
  if (!note) return true
  if (event.email_event_type === 'CUSTOM_NOTE') return false
  const normalizedSummary = summary.replace(/^Notes:\s*/i, '').trim()
  return normalizedSummary !== note
}

function getCleanedEventSummary(event) {
  if (!event?.email_summary) return ''
  const summary = String(event.email_summary).trim()
  const note = String(event.raw_payload?.notes || '').trim()
  if (note && summary.includes(`Notes: ${note}`)) {
    return summary.replace(`Notes: ${note}`, '').trim()
  }
  return summary
}

function startEditingEventNote(event) {
  editingNoteEventId.value = event.id
  editingNoteText.value = event.raw_payload?.notes || ''
}

function cancelEditingEventNote() {
  editingNoteEventId.value = null
  editingNoteText.value = ''
}

async function saveEditingEventNote(event) {
  if (!event?.id || isSavingNote.value) return
  const trimmed = editingNoteText.value.trim()
  if (!trimmed) {
    uiStore.showToast('Note cannot be empty', 'warning')
    return
  }
  isSavingNote.value = true
  try {
    await EventsAPI.update(event.id, { notes: trimmed })
    if (!event.raw_payload) event.raw_payload = {}
    event.raw_payload.notes = trimmed
    if (event.email_event_type === 'CUSTOM_NOTE') {
      event.email_summary = trimmed
    }
    editingNoteEventId.value = null
    editingNoteText.value = ''
    uiStore.showToast('Note updated', 'success')
    if (appStore.selectedApplication?.id) {
      await Promise.all([
        appStore.fetchApplicationDetail(appStore.selectedApplication.id),
        appStore.fetchApplications(true),
      ])
    }
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to update note', 'error')
  } finally {
    isSavingNote.value = false
  }
}

// Timeline Event / Email Viewer Modal State
const viewingEmailEvent = ref(null)
const emailModalViewMode = ref('formatted') // 'formatted' | 'raw'

function openEmailViewer(event) {
  viewingEmailEvent.value = event
  emailModalViewMode.value = 'formatted'
}

function isEmailEvent(event) {
  if (!event) return false
  if (['PRE_APPLICATION_ASSESSMENT', 'JOB_EVALUATION', 'APPLICATION_ASSESSMENT', 'NOTE', 'STAGE_CHANGE', 'STATUS_CHANGE', 'MOCK_INTERVIEW_COMPLETED', 'SYSTEM_ARCHIVE'].includes(event.email_event_type)) {
    return false
  }
  if (['INTAKE', 'SYSTEM', 'MANUAL', 'JOB_POSTING'].includes(event.source_channel)) {
    return false
  }
  if (event.source_channel === 'EMAIL' || event.source_channel === 'STAGING') {
    return true
  }
  return Boolean(event.email_sender || event.email_raw_body || event.email_message_id)
}

function formatDisplayPayload(payload) {
  if (!payload || typeof payload !== 'object') return {}
  const res = {}
  for (const [k, v] of Object.entries(payload)) {
    if (['notes', 'structured_spec', 'match_analysis'].includes(k)) continue
    if (v !== null && v !== undefined && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
      res[k.replace(/_/g, ' ')] = String(v)
    }
  }
  return res
}

async function handleToggleArchive() {
  if (!appStore.selectedApplication) return
  isArchiving.value = true
  try {
    const isCurrentlyArchived = appStore.selectedApplication.status === 'ARCHIVED'
    const targetStatus = isCurrentlyArchived ? 'APPLIED' : 'ARCHIVED'
    await appStore.transitionApplication(appStore.selectedApplication.id, { status: targetStatus })
    uiStore.showToast(isCurrentlyArchived ? 'Application unarchived' : 'Application archived', 'info')
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to update archive status', 'error')
  } finally {
    isArchiving.value = false
  }
}

async function handleDeleteEvent(event) {
  if (!confirm(`Are you sure you want to delete this "${event.email_event_type || 'timeline'}" event?`)) {
    return
  }
  deletingEventId.value = event.id
  try {
    await EventsAPI.delete(event.id)
    uiStore.showToast('Event deleted successfully', 'info')
    if (appStore.selectedApplication?.id) {
      await appStore.fetchApplicationDetail(appStore.selectedApplication.id)
      await appStore.fetchApplications()
    }
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to delete event', 'error')
  } finally {
    deletingEventId.value = null
  }
}

const isMovingEventId = ref(null)

async function handleMoveEventToStaging(event) {
  if (!event || !event.id) return
  isMovingEventId.value = event.id
  try {
    await EventsAPI.moveToStaging(event.id)
    uiStore.showToast('Email event unlinked and moved to Staging Queue', 'info')
    await uiStore.fetchPendingStagingCount()
    if (appStore.selectedApplication?.id) {
      await appStore.fetchApplicationDetail(appStore.selectedApplication.id)
      await appStore.fetchApplications()
    }
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to move event to staging', 'error')
  } finally {
    isMovingEventId.value = null
  }
}

const structuredSpec = computed(() => {
  return appStore.selectedApplication?.job_posting?.structured_spec || null
})

function openLogActivity() {
  isLogActivityModalOpen.value = true
}

async function onActivityLogged() {
  if (appStore.selectedApplication?.id) {
    await appStore.fetchApplicationDetail(appStore.selectedApplication.id)
    await appStore.fetchApplications()
  }
}
const isDeleting = ref(false)
const isReaderModalOpen = ref(false)

// Header inline editing state (Job Position Title)
const isEditingHeader = ref(false)
const isSavingHeader = ref(false)
const headerEditForm = ref({
  position: '',
})

// Header inline editing state (Job Posting URL)
const isEditingJobUrl = ref(false)
const isSavingJobUrl = ref(false)
const jobUrlDraft = ref('')

function startEditJobUrl() {
  if (!appStore.selectedApplication) return
  jobUrlDraft.value = appStore.selectedApplication.job_url || ''
  isEditingJobUrl.value = true
}

function cancelEditJobUrl() {
  isEditingJobUrl.value = false
  jobUrlDraft.value = ''
}

async function saveEditJobUrl() {
  if (!appStore.selectedApplication) return
  let url = jobUrlDraft.value.trim()
  if (url && !/^https?:\/\//i.test(url)) {
    url = `https://${url}`
  }

  isSavingJobUrl.value = true
  try {
    await appStore.updateApplication(appStore.selectedApplication.id, {
      job_url: url || null,
    })
    uiStore.showToast(url ? 'Job posting URL saved' : 'Job posting URL cleared', 'success')
    isEditingJobUrl.value = false
    await appStore.fetchApplications(true)
    await appStore.fetchApplicationDetail(appStore.selectedApplication.id)
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to update job URL', 'error')
  } finally {
    isSavingJobUrl.value = false
  }
}

function startEditHeader() {
  if (!appStore.selectedApplication) return
  headerEditForm.value = {
    position: appStore.selectedApplication.position || '',
  }
  isEditingHeader.value = true
}

function cancelEditHeader() {
  isEditingHeader.value = false
}

async function handleChangeCompany(company) {
  if (!appStore.selectedApplication || !company?.id) return
  try {
    await appStore.updateApplication(appStore.selectedApplication.id, {
      company_id: company.id,
    })
    uiStore.showToast(`Reassigned to ${company.name}`, 'success')
    await appStore.fetchApplications()
    await appStore.fetchApplicationDetail(appStore.selectedApplication.id)
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to update company', 'error')
  }
}

async function openCompanyDrawerForCurrentApp() {
  const app = appStore.selectedApplication
  if (!app) return

  const companyId = app.company?.id || app.company_id
  if (companyId) {
    uiStore.openCompanyDrawer(companyId)
    return
  }

  const name = app.company?.name || app.company_name
  const domain = app.company?.domain
  if (!name && !domain) return

  try {
    const res = await CompaniesAPI.list({ q: name || domain })
    const list = res.data?.items || res.data || []
    const cleanName = name?.trim().toLowerCase()
    const cleanDom = domain?.trim().toLowerCase()
    const match =
      list.find(
        (c) =>
          (cleanName && c.name?.toLowerCase() === cleanName) ||
          (cleanDom && c.domain?.toLowerCase() === cleanDom)
      ) || list[0]

    if (match?.id) {
      uiStore.openCompanyDrawer(match.id)
    } else {
      uiStore.showToast('Company profile not found in directory.', 'info')
    }
  } catch (err) {
    console.error('Failed to open company drawer:', err)
  }
}

async function saveEditHeader() {
  if (!appStore.selectedApplication) return
  const position = headerEditForm.value.position.trim()
  if (!position) {
    uiStore.showToast('Please provide a valid position title', 'error')
    return
  }

  isSavingHeader.value = true
  try {
    await appStore.updateApplication(appStore.selectedApplication.id, {
      position,
    })
    uiStore.showToast('Position updated', 'success')
    isEditingHeader.value = false
    await appStore.fetchApplications()
    await appStore.fetchApplicationDetail(appStore.selectedApplication.id)
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to update position', 'error')
  } finally {
    isSavingHeader.value = false
  }
}

// Job Spec formatting and inline editing handlers
function formatJobSpecCompensation(app) {
  const jp = app?.job_posting
  const spec = structuredSpec.value
  const matchPayload = app?.match_analysis_payload
  if (!jp && !spec?.compensation_text && !matchPayload?.salary_min && !matchPayload?.salary_max) return 'Not Specified'

  const min = jp?.salary_min ?? spec?.salary_min ?? matchPayload?.salary_min
  const max = jp?.salary_max ?? spec?.salary_max ?? matchPayload?.salary_max
  const curr = jp?.currency || spec?.currency || matchPayload?.currency || uiStore.defaultCurrency || 'USD'
  const sym = getCurrencySymbol(curr)

  const period = spec?.salary_period || matchPayload?.salary_period || jp?.salary_period || ''
  let suffix = ''
  if (period === 'YEARLY') suffix = ' / yr'
  else if (period === 'MONTHLY') suffix = ' / mo'
  else if (period === 'HOURLY') suffix = ' / hr'

  if (min !== null && min !== undefined && max !== null && max !== undefined) {
    return `${sym}${Number(min).toLocaleString()} – ${sym}${Number(max).toLocaleString()}${suffix}`
  }
  if (min !== null && min !== undefined) {
    return `From ${sym}${Number(min).toLocaleString()}${suffix}`
  }
  if (max !== null && max !== undefined) {
    return `Up to ${sym}${Number(max).toLocaleString()}${suffix}`
  }
  if (spec?.compensation_text) {
    return spec.compensation_text
  }
  return 'Not Specified'
}

function formatJobSpecLocation(app) {
  const jp = app?.job_posting
  const spec = structuredSpec.value
  const loc = jp?.location || spec?.location_text || ''
  const model = jp?.work_model || spec?.workplace_type || ''

  if (loc && model) {
    return `${loc} (${model})`
  }
  if (loc) return loc
  if (model) return `(${model})`
  return 'Not Specified'
}

// Compensation Inline Editing
const isEditingComp = ref(false)
const isSavingComp = ref(false)
const compEditForm = ref({
  salary_min: null,
  salary_max: null,
  currency: 'USD',
})

function startEditComp() {
  const jp = appStore.selectedApplication?.job_posting
  const spec = structuredSpec.value
  const matchPayload = appStore.selectedApplication?.match_analysis_payload
  compEditForm.value = {
    salary_min: jp?.salary_min ?? spec?.salary_min ?? matchPayload?.salary_min ?? null,
    salary_max: jp?.salary_max ?? spec?.salary_max ?? matchPayload?.salary_max ?? null,
    currency: jp?.currency || spec?.currency || matchPayload?.currency || uiStore.defaultCurrency || 'USD',
  }
  isEditingComp.value = true
}

function cancelEditComp() {
  isEditingComp.value = false
}

async function saveEditComp() {
  if (!appStore.selectedApplication) return
  isSavingComp.value = true
  try {
    const payload = {
      salary_min: compEditForm.value.salary_min !== null && compEditForm.value.salary_min !== ''
        ? Number(compEditForm.value.salary_min)
        : null,
      salary_max: compEditForm.value.salary_max !== null && compEditForm.value.salary_max !== ''
        ? Number(compEditForm.value.salary_max)
        : null,
      currency: compEditForm.value.currency || uiStore.defaultCurrency || 'USD',
    }
    await appStore.updateApplication(appStore.selectedApplication.id, payload)
    uiStore.showToast('Compensation details updated', 'success')
    isEditingComp.value = false
    await appStore.fetchApplications()
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to update compensation', 'error')
  } finally {
    isSavingComp.value = false
  }
}

// Location & Workplace Inline Editing
const isEditingLocation = ref(false)
const isSavingLocation = ref(false)
const locationEditForm = ref({
  location: '',
  work_model: '',
})

function startEditLocation() {
  const jp = appStore.selectedApplication?.job_posting
  const spec = structuredSpec.value
  locationEditForm.value = {
    location: jp?.location || spec?.location_text || '',
    work_model: jp?.work_model || spec?.workplace_type || '',
  }
  isEditingLocation.value = true
}

function cancelEditLocation() {
  isEditingLocation.value = false
}

async function saveEditLocation() {
  if (!appStore.selectedApplication) return
  isSavingLocation.value = true
  try {
    const payload = {
      location: locationEditForm.value.location.trim() || null,
      work_model: locationEditForm.value.work_model || null,
    }
    await appStore.updateApplication(appStore.selectedApplication.id, payload)
    uiStore.showToast('Location & workplace updated', 'success')
    isEditingLocation.value = false
    await appStore.fetchApplications()
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to update location & workplace', 'error')
  } finally {
    isSavingLocation.value = false
  }
}


// In-drawer Action Item creation state
const showNewTaskForm = ref(false)
const isCreatingDrawerTask = ref(false)
const newDrawerTask = ref({
  title: '',
  urgency: 'MEDIUM',
  due_date: '',
})

// Transition modal state
const showTransitionModal = ref(false)
const isSubmittingTransition = ref(false)
const transitionTargetStatus = ref('')
const transitionForm = ref({
  interview_stage: 'Technical / Coding Round',
  scheduled_at: '',
  offered_salary: null,
  currency: 'USD',
  offer_received_date: '',
  decision_deadline: '',
  rejection_date: '',
  rejection_reason: 'Resume / Initial Screen',
  notes: '',
})

// Post-hire celebration modal
const showPostHireModal = ref(false)
const lastHiredAppId = ref(null)

function handlePostHireClose() {
  showPostHireModal.value = false
  lastHiredAppId.value = null
}

watch(
  () => transitionForm.value.interview_stage,
  (newStage) => {
    if (newStage === 'Task Completed / Awaiting Response') {
      transitionForm.value.scheduled_at = ''
    }
  }
)

// Match Analysis Modal State
const isMatchModalOpen = ref(false)

// Job Spec Intake / Analysis State
const isAnalyzingSpec = ref(false)
const specAnalysisStage = ref('FETCHING')
const showReanalyzeForm = ref(false)
const specForm = ref({
  job_url: '',
  raw_description: '',
})
let specPollTimer = null

function stopSpecPolling() {
  if (specPollTimer) {
    clearInterval(specPollTimer)
    specPollTimer = null
  }
}

onUnmounted(() => {
  stopSpecPolling()
})

watch(
  () => appStore.selectedApplication?.id,
  () => {
    stopSpecPolling()
    isAnalyzingSpec.value = false
    showReanalyzeForm.value = false
    if (appStore.selectedApplication) {
      specForm.value.job_url = appStore.selectedApplication.job_url || ''
      specForm.value.raw_description = ''
    }
  },
  { immediate: true }
)

async function handleAnalyzeSpec() {
  if (!appStore.selectedApplication) return
  if (!(await uiStore.ensureAIReady())) return

  const jobUrl = specForm.value.job_url.trim()
  const rawDesc = specForm.value.raw_description.trim()

  if (!jobUrl && !rawDesc) {
    uiStore.showToast('Please provide a job URL or paste a job description', 'warning')
    return
  }

  isAnalyzingSpec.value = true
  specAnalysisStage.value = 'FETCHING'
  stopSpecPolling()

  try {
    const res = await ApplicationsAPI.analyzeSpec(appStore.selectedApplication.id, {
      job_url: jobUrl || undefined,
      raw_description: rawDesc || undefined,
    })

    const task = res.data
    if (task.status === 'COMPLETED') {
      await appStore.fetchApplicationDetail(appStore.selectedApplication.id)
      await appStore.fetchApplications()
      isAnalyzingSpec.value = false
      showReanalyzeForm.value = false
      uiStore.showToast('Job spec & assessment generated successfully!', 'success')
      return
    }

    if (task.status === 'FAILED') {
      isAnalyzingSpec.value = false
      uiStore.showToast(task.error_message || 'Job spec analysis failed', 'error')
      return
    }

    // Start Polling Task
    specAnalysisStage.value = task.stage || 'FETCHING'
    specPollTimer = setInterval(async () => {
      try {
        const pollRes = await IntakeAPI.getEvaluation(task.id)
        const updatedTask = pollRes.data
        if (updatedTask.stage) {
          specAnalysisStage.value = updatedTask.stage
        }
        if (updatedTask.status === 'COMPLETED') {
          stopSpecPolling()
          await appStore.fetchApplicationDetail(appStore.selectedApplication.id)
          await appStore.fetchApplications()
          isAnalyzingSpec.value = false
          showReanalyzeForm.value = false
          uiStore.showToast('Job spec & assessment generated successfully!', 'success')
        } else if (updatedTask.status === 'FAILED' || updatedTask.status === 'CANCELLED') {
          stopSpecPolling()
          isAnalyzingSpec.value = false
          uiStore.showToast(updatedTask.error_message || 'Job spec analysis failed', 'error')
        }
      } catch (pollErr) {
        console.error('Error polling spec task:', pollErr)
      }
    }, 1500)
  } catch (err) {
    isAnalyzingSpec.value = false
    stopSpecPolling()
    uiStore.showToast(err.response?.data?.detail || err.message || 'Failed to start job spec analysis', 'error')
  }
}

// AI Tools Dropdown Menu State
const isAiMenuOpen = ref(false)

function openMatchAssessmentModal() {
  isAiMenuOpen.value = false
  isMatchModalOpen.value = true
}

function openFormQAModal() {
  isAiMenuOpen.value = false
  if (appStore.selectedApplication?.id) {
    uiStore.openAppQuestionsModal(appStore.selectedApplication.id)
  }
}

function openCoverLetterModal() {
  isAiMenuOpen.value = false
  if (appStore.selectedApplication?.id) {
    uiStore.openCoverLetterModal(appStore.selectedApplication.id)
  }
}

// Interview Guide state
const isGenerating = ref(false)
const showConfigPanel = ref(false)
const showAdvanced = ref(false)

const progressCompleted = ref(0)
const progressTotal = ref(6)
const progressPercent = ref(0)
const currentStepName = ref('')

const selectedLanguage = ref('en')
const recursionLimit = ref(25)
const selectedSections = ref([
  'role_company_brief',
  'strategic_fit_pitch',
  'star_stories',
  'question_defenses',
  'interviewer_questions',
  'prep_checklist',
])

const ALL_SECTIONS = [
  { id: 'role_company_brief', label: 'Role & Company Brief', desc: 'Culture signals, engineering priorities & team context' },
  { id: 'strategic_fit_pitch', label: 'Strategic Fit & Elevator Pitch', desc: '60-90s tailored introduction hook & overlap highlights' },
  { id: 'star_stories', label: 'Tailored STAR Stories', desc: '3-4 metric-driven STAR stories tailored to job requirements' },
  { id: 'question_defenses', label: 'Behavioral & Technical Question Defenses', desc: 'Top domain questions & gap mitigation talking points' },
  { id: 'interviewer_questions', label: 'High-Leverage Questions to Ask', desc: 'Smart questions for recruiter & technical hiring rounds' },
  { id: 'prep_checklist', label: 'Final Pre-Interview Checklist', desc: 'Critical morning-of review items & strategy recap' },
]

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'pt', label: 'Português (Portuguese)' },
  { code: 'es', label: 'Español (Spanish)' },
  { code: 'de', label: 'Deutsch (German)' },
  { code: 'fr', label: 'Français (French)' },
  { code: 'it', label: 'Italiano (Italian)' },
  { code: 'nl', label: 'Nederlands (Dutch)' },
]

function toggleSection(sectionId) {
  const idx = selectedSections.value.indexOf(sectionId)
  if (idx > -1) {
    if (selectedSections.value.length === 1) {
      uiStore.showToast('At least one section must be selected', 'warning')
      return
    }
    selectedSections.value.splice(idx, 1)
  } else {
    selectedSections.value.push(sectionId)
  }
}

function selectAllSections() {
  selectedSections.value = ALL_SECTIONS.map((s) => s.id)
}

// Company Research state for Interview Guide
const includeCompanyResearch = ref(true)
const companyResearch = ref(null)
const isRefreshingResearch = ref(false)
const isResearchExpanded = ref(false)

async function fetchCompanyResearchForGuide() {
  const app = appStore.selectedApplication
  if (!app) return

  let cr = app.company?.company_research
  const compId = app.company?.id || app.company_id
  if ((!cr || Object.keys(cr).length === 0) && compId) {
    try {
      const compRes = await CompaniesAPI.get(compId)
      if (compRes.data?.company_research && Object.keys(compRes.data.company_research).length > 0) {
        cr = compRes.data.company_research
        if (app.company) {
          app.company.company_research = cr
        }
      }
    } catch (cErr) {
      console.warn('Could not fetch company direct research for guide:', cErr)
    }
  }
  companyResearch.value = cr && Object.keys(cr).length > 0 ? JSON.parse(JSON.stringify(cr)) : null
}

async function handleRefreshCompanyResearch() {
  const compId = appStore.selectedApplication?.company?.id || appStore.selectedApplication?.company_id
  if (!compId) {
    uiStore.showToast('No company linked to this application', 'warning')
    return
  }
  isRefreshingResearch.value = true
  try {
    const res = await CompaniesAPI.refreshResearch(compId)
    const updated = res.data?.company_research
    if (updated) {
      companyResearch.value = JSON.parse(JSON.stringify(updated))
      if (appStore.selectedApplication?.company) {
        appStore.selectedApplication.company.company_research = updated
      }
    }
    uiStore.showToast('Company research refreshed successfully!', 'success')
  } catch (err) {
    uiStore.showToast(err.response?.data?.detail || 'Failed to refresh company research', 'error')
  } finally {
    isRefreshingResearch.value = false
  }
}

async function handleGenerateGuide() {
  if (!(await uiStore.ensureAIReady())) return

  if (selectedSections.value.length === 0) {
    uiStore.showToast('Please select at least one section to generate', 'warning')
    return
  }

  isGenerating.value = true
  progressCompleted.value = 0
  progressTotal.value = selectedSections.value.length
  progressPercent.value = 0
  currentStepName.value = 'Starting interview guide synthesis...'

  const payload = {
    language: selectedLanguage.value,
    selected_sections: selectedSections.value,
    recursion_limit: Number(recursionLimit.value) || 25,
    include_company_research: includeCompanyResearch.value,
    company_research: includeCompanyResearch.value ? companyResearch.value : null,
  }

  try {
    const response = await fetch(`/api/v1/applications/${appStore.selectedApplication.id}/interview-guide/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      const errJson = await response.json().catch(() => null)
      throw new Error(errJson?.detail || errJson?.error || `HTTP ${response.status} error`)
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()

      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed.startsWith('data:')) {
          const rawData = trimmed.slice(5).trim()
          if (!rawData) continue
          try {
            const data = JSON.parse(rawData)
            if (data.type === 'progress') {
              if (data.completed !== undefined) progressCompleted.value = Number(data.completed)
              if (data.total !== undefined) progressTotal.value = Number(data.total)
              if (data.percent !== undefined) progressPercent.value = Number(data.percent)
              if (data.step) {
                if (data.step === 'extract_baseline') currentStepName.value = 'Extracting candidate & role baseline...'
                else if (data.step === 'gather_company_intelligence') currentStepName.value = 'Compiling company intelligence...'
                else if (data.step === 'generate_section_node') currentStepName.value = `Drafting section ${progressCompleted.value + 1} of ${progressTotal.value}...`
                else if (data.step === 'finalize_guide') currentStepName.value = 'Finalizing interview guide...'
                else currentStepName.value = `Processing: ${data.step}`
              }
            } else if (data.type === 'complete') {
              progressCompleted.value = progressTotal.value
              progressPercent.value = 100
              if (data.interview_guide_html) {
                appStore.selectedApplication.interview_guide_html = data.interview_guide_html
                appStore.selectedApplication.interview_guide_language = data.interview_guide_language || selectedLanguage.value
                appStore.selectedApplication.interview_guide_generated_at = data.interview_guide_generated_at
              }
            } else if (data.error) {
              throw new Error(data.error)
            }
          } catch (e) {
            if (e.message && e.message !== rawData) throw e
          }
        }
      }
    }

    // Refresh application from database
    const refreshed = await ApplicationsAPI.get(appStore.selectedApplication.id)
    appStore.selectedApplication = refreshed.data
    showConfigPanel.value = false
    uiStore.showToast('Interview Preparation Guide generated successfully!', 'success')
    appStore.fetchApplications()
  } catch (err) {
    uiStore.showToast(err.response?.data?.detail || err.message || 'Failed to generate interview guide', 'error')
  } finally {
    isGenerating.value = false
  }
}

async function handleClearGuide() {
  if (!confirm('Are you sure you want to clear this interview preparation guide?')) return
  try {
    const res = await ApplicationsAPI.clearInterviewGuide(appStore.selectedApplication.id)
    appStore.selectedApplication = res.data
    showConfigPanel.value = true
    uiStore.showToast('Interview guide cleared', 'info')
    appStore.fetchApplications()
  } catch (err) {
    uiStore.showToast('Failed to clear interview guide', 'error')
  }
}

function openGuideInNewTab() {
  const routeData = router.resolve({ name: 'InterviewGuide', params: { id: appStore.selectedApplication.id } })
  window.open(routeData.href, '_blank')
}

const INTERVIEW_STAGES = [
  'Interview Requested / Scheduling',
  'Recruiter Screen',
  'Technical / Coding Round',
  'Final / Hiring Manager Round',
  'Task Completed / Awaiting Response',
]

const REJECTION_REASONS = [
  'Resume / Initial Screen',
  'Assessment / Take-Home Test',
  'Technical Round Fit',
  'System Design / Culture Fit',
  'Offer Declined by Candidate',
  'Position Closed / Cancelled',
  'Ghosted / No Response',
  'Other',
]


watch(
  () => [activeTab.value, appStore.selectedApplication?.id],
  ([newTab, _]) => {
    if (newTab === 'guide' && appStore.selectedApplication) {
      if (appStore.selectedApplication.interview_guide_language) {
        selectedLanguage.value = appStore.selectedApplication.interview_guide_language
      }
      if (appStore.selectedApplication.interview_guide_preferences?.selected_sections) {
        selectedSections.value = appStore.selectedApplication.interview_guide_preferences.selected_sections
      }
      if (appStore.selectedApplication.interview_guide_preferences?.recursion_limit) {
        recursionLimit.value = appStore.selectedApplication.interview_guide_preferences.recursion_limit
      }
      showConfigPanel.value = !appStore.selectedApplication.interview_guide_html
      fetchCompanyResearchForGuide()
    }
  },
  { immediate: true }
)

watch(
  () => uiStore.activeDetailId,
  (newId) => {
    isEditingJobUrl.value = false
    isEditingHeader.value = false
    if (newId) {
      appStore.fetchApplicationDetail(newId)
    }
  },
  { immediate: true }
)

const hasJobSpecData = computed(() => {
  const app = appStore.selectedApplication
  if (!app) return false
  const jp = app.job_posting
  if (structuredSpec.value && Object.keys(structuredSpec.value).length > 0) return true
  if (!jp) return false
  if (jp.description_markdown && jp.description_markdown.trim()) return true
  if (jp.salary_min !== null && jp.salary_min !== undefined) return true
  if (jp.salary_max !== null && jp.salary_max !== undefined) return true
  if (jp.location && jp.location.trim()) return true
  if (jp.work_model && jp.work_model.trim()) return true
  if (jp.required_skills && jp.required_skills.length > 0) return true
  return false
})

const parsedJobSpecSections = computed(() => {
  const md = appStore.selectedApplication?.job_posting?.description_markdown || ''
  if (!md) return []

  let cleaned = md.split(/(?:---|\*\*\*)\s*\n*AI Candidate Fit/i)[0]
  cleaned = cleaned.split(/##\s*AI Candidate Fit/i)[0]

  const lines = cleaned.split('\n')
  const sections = []
  let currentSection = { title: 'Overview', content: [] }

  for (const line of lines) {
    const headerMatch = line.match(/^(#{1,3})\s+(.*)$/)
    if (headerMatch) {
      if (currentSection.content.length > 0 || currentSection.title !== 'Overview') {
        sections.push({ title: currentSection.title, content: currentSection.content.join('\n').trim() })
      }
      currentSection = { title: headerMatch[2], content: [] }
    } else {
      currentSection.content.push(line)
    }
  }
  if (currentSection.content.length > 0) {
    sections.push({ title: currentSection.title, content: currentSection.content.join('\n').trim() })
  }

  return sections.filter(s => s.content || s.title !== 'Overview')
})

function renderMarkdownText(text) {
  let html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
  html = html.replace(/\*(.*?)\*/g, '<em>$1</em>')

  const lines = html.split('\n')
  let inList = false
  let out = []

  for (const line of lines) {
    const bulletMatch = line.match(/^[\-\*]\s+(.*)$/)
    if (bulletMatch) {
      if (!inList) {
        inList = true
        out.push('<ul class="jd-list">')
      }
      out.push(`<li>${bulletMatch[1]}</li>`)
    } else {
      if (inList) {
        inList = false
        out.push('</ul>')
      }
      out.push(line)
    }
  }
  if (inList) out.push('</ul>')

  return out.join('\n').replace(/\n/g, '<br>').replace(/<br><ul/g, '<ul').replace(/\/ul><br>/g, '</ul>')
}


function handleStatusSelect(e) {
  const newStatus = e.target.value
  if (!appStore.selectedApplication || newStatus === appStore.selectedApplication.status) return

  if (['TECHNICAL_INTERVIEW', 'OFFER', 'REJECTED', 'HIRED', 'WITHDRAWN'].includes(newStatus)) {
    transitionTargetStatus.value = newStatus
    const today = new Date().toISOString().substring(0, 10)
    transitionForm.value = {
      interview_stage: 'Interview Requested / Scheduling',
      scheduled_at: '',
      offered_salary: appStore.selectedApplication.job_posting?.salary_max || null,
      currency: uiStore.defaultCurrency || 'USD',
      offer_received_date: today,
      decision_deadline: '',
      rejection_date: today,
      rejection_reason: 'Resume / Initial Screen',
      notes: '',
    }
    showTransitionModal.value = true
  } else {
    executeDirectTransition(newStatus)
  }
}

const latestEvent = computed(() => {
  const events = appStore.selectedApplication?.events
  if (!events || events.length === 0) return null
  return events[0]
})

function close() {
  uiStore.closeDetail()
}

function getAppSubPhaseLabel(app) {
  if (!app) return ''
  const status = app.status || 'APPLIED'
  const payload = app.latest_event?.raw_payload || app.events?.[0]?.raw_payload || {}

  if (status === 'TECHNICAL_INTERVIEW') {
    return payload.interview_stage || 'Technical Round 1'
  }
  if (status === 'OFFER') {
    const sal = payload.offered_salary || app.job_posting?.salary_max || app.job_posting?.salary_min
    const curr = payload.currency || app.job_posting?.currency || 'USD'
    return sal ? `$${Number(sal).toLocaleString()} ${curr}` : 'Offer Package'
  }
  if (status === 'REJECTED') {
    return payload.rejection_reason || 'Rejection Notice'
  }
  if (status === 'ASSESSMENT') return 'AI Assessment'
  return 'Applied'
}

function getInterviewDate(app) {
  if (!app) return null
  const payload = app.latest_event?.raw_payload || app.events?.[0]?.raw_payload || {}
  const dateStr = payload.scheduled_at
  if (!dateStr) return null
  try {
    const d = new Date(dateStr)
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  } catch {
    return dateStr
  }
}

function openEditModal() {
  const app = appStore.selectedApplication
  if (!app) return
  transitionTargetStatus.value = app.status || 'APPLIED'
  const today = new Date().toISOString().substring(0, 10)
  const existingPayload = app.latest_event?.raw_payload || app.events?.[0]?.raw_payload || {}

  const isAlreadyOffer = app.status === 'OFFER'
  const initialCurrency = (isAlreadyOffer && existingPayload.currency)
    ? existingPayload.currency
    : (uiStore.defaultCurrency || 'USD')

  transitionForm.value = {
    interview_stage: existingPayload.interview_stage || 'Interview Requested / Scheduling',
    scheduled_at: existingPayload.scheduled_at ? toLocalDatetimeString(existingPayload.scheduled_at) : '',
    offered_salary: existingPayload.offered_salary || app.job_posting?.salary_max || app.job_posting?.salary_min || null,
    currency: initialCurrency,
    offer_received_date: existingPayload.offer_received_date || today,
    decision_deadline: existingPayload.decision_deadline || '',
    rejection_date: existingPayload.rejection_date || today,
    rejection_reason: existingPayload.rejection_reason || 'Resume / Initial Screen',
    notes: '',
  }
  showTransitionModal.value = true
}

function getTransitionModalTitle() {
  const company = appStore.selectedApplication?.company?.name || 'Application'
  const currentStatus = appStore.selectedApplication?.status
  if (currentStatus === transitionTargetStatus.value) {
    if (transitionTargetStatus.value === 'OFFER') return `Update Offer for ${company}`
    if (transitionTargetStatus.value === 'TECHNICAL_INTERVIEW') return `Update Interview Stage for ${company}`
    return `Update Details for ${company}`
  }
  return `Move to ${transitionTargetStatus.value ? transitionTargetStatus.value.replace('_', ' ') : 'Stage'}`
}

async function executeDirectTransition(status) {
  if (!appStore.selectedApplication) return
  try {
    await appStore.transitionApplication(appStore.selectedApplication.id, { status })
    uiStore.showToast(`Updated status to ${status}`, 'success')
  } catch (err) {
    uiStore.showToast(err.message, 'error')
  }
}

async function confirmTransitionSubmit() {
  if (!appStore.selectedApplication) return
  isSubmittingTransition.value = true
  try {
    const payload = {
      status: transitionTargetStatus.value,
      notes: transitionForm.value.notes || undefined,
    }
    if (transitionTargetStatus.value === 'TECHNICAL_INTERVIEW') {
      payload.interview_stage = transitionForm.value.interview_stage
      payload.scheduled_at = transitionForm.value.scheduled_at
        ? (transitionForm.value.scheduled_at.length === 16 ? `${transitionForm.value.scheduled_at}:00` : transitionForm.value.scheduled_at)
        : undefined
    } else if (transitionTargetStatus.value === 'OFFER') {
      payload.offered_salary = transitionForm.value.offered_salary ? Number(transitionForm.value.offered_salary) : undefined
      payload.currency = transitionForm.value.currency
      payload.offer_received_date = transitionForm.value.offer_received_date || undefined
      payload.decision_deadline = transitionForm.value.decision_deadline || undefined
    } else if (transitionTargetStatus.value === 'REJECTED') {
      payload.rejection_reason = transitionForm.value.rejection_reason
      payload.rejection_date = transitionForm.value.rejection_date || undefined
    }

    await appStore.transitionApplication(appStore.selectedApplication.id, payload)

    if (transitionTargetStatus.value === 'HIRED') {
      lastHiredAppId.value = appStore.selectedApplication.id
      showTransitionModal.value = false
      showPostHireModal.value = true
      isSubmittingTransition.value = false
      return
    }

    uiStore.showToast(`Application transitioned to ${transitionTargetStatus.value}`, 'success')
    showTransitionModal.value = false
  } catch (err) {
    uiStore.showToast(err.message, 'error')
  } finally {
    isSubmittingTransition.value = false
  }
}

async function handleDeleteApplication() {
  if (!appStore.selectedApplication) return
  isDeleting.value = true
  try {
    await appStore.deleteApplication(appStore.selectedApplication.id)
    uiStore.showToast('Application deleted successfully', 'info')
    showDeleteConfirm.value = false
    close()
  } catch (err) {
    uiStore.showToast(err.message, 'error')
  } finally {
    isDeleting.value = false
  }
}

async function handleCreateDrawerTask() {
  if (!newDrawerTask.value.title.trim() || !appStore.selectedApplication) return
  isCreatingDrawerTask.value = true
  try {
    const payload = {
      application_id: appStore.selectedApplication.id,
      title: newDrawerTask.value.title.trim(),
      urgency: newDrawerTask.value.urgency,
      status: 'PENDING',
      due_date: newDrawerTask.value.due_date ? new Date(newDrawerTask.value.due_date).toISOString() : null,
    }
    await ActionItemsAPI.create(payload)
    uiStore.showToast('Action item added', 'success')
    newDrawerTask.value = { title: '', urgency: 'MEDIUM', due_date: '' }
    showNewTaskForm.value = false
    await Promise.all([
      appStore.fetchApplicationDetail(appStore.selectedApplication.id),
      appStore.fetchApplications(true),
    ])
  } catch (err) {
    uiStore.showToast(err.message || 'Failed to create action item', 'error')
  } finally {
    isCreatingDrawerTask.value = false
  }
}

async function handleToggleDrawerTask(action) {
  const newStatus = action.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED'
  action.status = newStatus
  try {
    await ActionItemsAPI.update(action.id, { status: newStatus })
    uiStore.showToast(newStatus === 'COMPLETED' ? 'Task completed' : 'Task marked pending', 'info')
    if (appStore.selectedApplication?.id) {
      await Promise.all([
        appStore.fetchApplicationDetail(appStore.selectedApplication.id),
        appStore.fetchApplications(true),
      ])
    }
  } catch (err) {
    action.status = newStatus === 'COMPLETED' ? 'PENDING' : 'COMPLETED'
    uiStore.showToast('Failed to update task status', 'error')
  }
}

async function handleDeleteDrawerTask(actionId) {
  try {
    await ActionItemsAPI.delete(actionId)
    uiStore.showToast('Task removed', 'info')
    await Promise.all([
      appStore.fetchApplicationDetail(appStore.selectedApplication.id),
      appStore.fetchApplications(true),
    ])
  } catch (err) {
    uiStore.showToast('Failed to delete task', 'error')
  }
}

function formatDate(isoStr) {
  if (!isoStr) return 'N/A'
  try {
    return new Date(isoStr).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  } catch {
    return isoStr
  }
}
</script>

<template>
  <div v-if="uiStore.activeDetailId" class="drawer-overlay-container">
    <Transition name="drawer-backdrop">
      <div v-if="uiStore.activeDetailId" class="drawer-backdrop" @click="close" />
    </Transition>

    <Transition name="drawer-slide">
      <div v-if="uiStore.activeDetailId" class="drawer-panel">
        <!-- Loading State -->
        <div v-if="appStore.loadingDetail" class="drawer-loading">
          <div class="pulse-dot"></div>
          <span>Loading application intelligence...</span>
        </div>

        <!-- Loaded Content -->
        <div v-else-if="appStore.selectedApplication" class="drawer-content">
          <!-- Drawer Header -->
          <div class="drawer-header">
            <div class="header-main">
              <div
                class="company-logo-btn"
                @click.stop="openCompanyDrawerForCurrentApp"
                title="Open company details"
              >
                <CompanyLogo
                  :name="appStore.selectedApplication.company?.name"
                  :domain="appStore.selectedApplication.company?.domain"
                  :size="44"
                  class="company-badge-large clickable"
                />
              </div>
              <div v-if="!isEditingHeader" class="header-titles">
                <div class="title-with-edit">
                  <h2
                    class="company-name clickable"
                    @click.stop="openCompanyDrawerForCurrentApp"
                    title="Open company details"
                  >
                    {{ appStore.selectedApplication.company?.name || 'Company' }}
                  </h2>
                  <CompanyPickerDropdown
                    :current-company-id="appStore.selectedApplication.company?.id || appStore.selectedApplication.company_id"
                    :current-company-name="appStore.selectedApplication.company?.name"
                    button-title="Change company"
                    @select="handleChangeCompany"
                  />
                </div>
                <div class="position-with-edit">
                  <div class="position-title" title="Click to edit" @click="startEditHeader">
                    {{ appStore.selectedApplication.position || 'Position Not Specified' }}
                  </div>
                  <button
                    class="btn-edit-inline"
                    title="Edit position title"
                    @click="startEditHeader"
                  >
                    <Edit2 :size="12" />
                  </button>
                </div>
                <!-- Company Website / Domain Link -->
                <div class="company-domain-row">
                  <a
                    v-if="appStore.selectedApplication.company?.domain"
                    :href="`https://${appStore.selectedApplication.company.domain.replace(/^https?:\/\//, '')}`"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="company-domain-link"
                    title="Open company website"
                  >
                    <Globe :size="12" />
                    <span>{{ appStore.selectedApplication.company.domain }}</span>
                    <ExternalLink :size="10" class="external-domain-icon" />
                  </a>
                  <button
                    v-else
                    class="btn-add-domain"
                    title="Open company details"
                    @click="openCompanyDrawerForCurrentApp"
                  >
                    <Globe :size="12" />
                    <span>Company details</span>
                  </button>
                </div>
              </div>

              <!-- Inline Editing Header Form (Position Only) -->
              <div v-else class="header-edit-form">
                <div class="edit-inputs-col">
                  <input
                    v-model="headerEditForm.position"
                    type="text"
                    placeholder="Job Position Title"
                    class="edit-input-field edit-input-position"
                    :disabled="isSavingHeader"
                    @keyup.enter="saveEditHeader"
                    @keyup.esc="cancelEditHeader"
                    autofocus
                  />
                </div>
                <div class="edit-actions-row">
                  <button
                    class="btn btn-primary btn-xs"
                    :disabled="isSavingHeader"
                    title="Save position"
                    @click="saveEditHeader"
                  >
                    <Loader2 v-if="isSavingHeader" class="animate-spin" :size="12" />
                    <Check v-else :size="12" />
                    <span>Save</span>
                  </button>
                  <button
                    class="btn btn-secondary btn-xs"
                    :disabled="isSavingHeader"
                    title="Cancel"
                    @click="cancelEditHeader"
                  >
                    <X :size="12" />
                    <span>Cancel</span>
                  </button>
                </div>
              </div>
            </div>

            <div class="header-actions-col">
              <div class="header-actions">
                <template v-if="appStore.selectedApplication.job_url">
                  <a
                    :href="appStore.selectedApplication.job_url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn-icon-action"
                    title="Open Original Job Posting"
                  >
                    <ExternalLink :size="16" />
                  </a>
                  <button
                    type="button"
                    class="btn-icon-action btn-edit-job-url"
                    title="Edit Job Posting URL"
                    @click="startEditJobUrl"
                  >
                    <Edit2 :size="13" />
                  </button>
                </template>
                <button
                  v-else
                  type="button"
                  class="btn-icon-action btn-add-job-url"
                  title="Add Job Posting URL"
                  @click="startEditJobUrl"
                >
                  <Plus :size="16" />
                </button>
                <!-- <button
                  class="btn-icon-danger"
                  title="Delete Application"
                  @click="showDeleteConfirm = true"
                >
                  <Trash2 :size="16" />
                </button> -->
                <button
                  class="btn-icon-action"
                  :title="appStore.selectedApplication.status === 'ARCHIVED' ? 'Unarchive Application (Restore to Active)' : 'Archive Application'"
                  :disabled="isArchiving"
                  @click="handleToggleArchive"
                >
                  <Loader2 v-if="isArchiving" class="animate-spin" :size="16" />
                  <ArchiveRestore v-else-if="appStore.selectedApplication.status === 'ARCHIVED'" :size="16" />
                  <Archive v-else :size="16" />
                </button>
              </div>
              <div class="header-applied-meta">
                <Calendar :size="12" class="text-muted" />
                <span>Applied {{ formatDate(appStore.selectedApplication.application_date || appStore.selectedApplication.created_at) }}</span>
              </div>
            </div>
          </div>

          <!-- Inline Job Posting URL Editor Bar -->
          <div v-if="isEditingJobUrl" class="job-url-editor-bar animate-fade-in">
            <div class="job-url-input-wrap">
              <LinkIcon :size="14" class="text-muted" />
              <input
                v-model="jobUrlDraft"
                type="url"
                placeholder="https://... (Job Posting URL)"
                class="job-url-input"
                :disabled="isSavingJobUrl"
                @keyup.enter="saveEditJobUrl"
                @keyup.esc="cancelEditJobUrl"
                autofocus
              />
            </div>
            <div class="job-url-editor-actions">
              <button
                type="button"
                class="btn btn-primary btn-xs"
                :disabled="isSavingJobUrl"
                @click="saveEditJobUrl"
              >
                <Loader2 v-if="isSavingJobUrl" class="animate-spin" :size="12" />
                <Check v-else :size="12" />
                <span>Save</span>
              </button>
              <button
                type="button"
                class="btn btn-secondary btn-xs"
                :disabled="isSavingJobUrl"
                @click="cancelEditJobUrl"
              >
                <X :size="12" />
                <span>Cancel</span>
              </button>
            </div>
          </div>

          <!-- Nav Tabs with AI Tools Menu on the right -->
          <div class="drawer-tabs">
            <div class="drawer-tabs-left">
              <button
                class="tab-item"
                :class="{ active: activeTab === 'timeline' }"
                @click="activeTab = 'timeline'"
              >
                <Clock :size="15" />
                <span>Timeline ({{ appStore.selectedApplication.events?.length || 0 }})</span>
              </button>

              <button
                class="tab-item"
                :class="{ active: activeTab === 'job_spec' }"
                @click="activeTab = 'job_spec'"
              >
                <FileText :size="15" />
                <span>Job Spec</span>
              </button>

              <button
                class="tab-item"
                :class="{ active: activeTab === 'actions' }"
                @click="activeTab = 'actions'"
              >
                <CheckSquare :size="15" />
                <span>Actions ({{ appStore.selectedApplication.action_items?.length || 0 }})</span>
              </button>

              <button
                class="tab-item"
                :class="{ active: activeTab === 'guide' }"
                @click="activeTab = 'guide'"
                title="Interview Guide"
              >
                <BookOpen :size="15" />
                <span>Guide</span>
                <span v-if="appStore.selectedApplication.has_interview_guide" class="guide-ready-indicator"></span>
              </button>
            </div>

            <!-- AI Tools Dropdown Menu on the right side -->
            <div class="drawer-tabs-right">
              <button
                type="button"
                class="btn-ai-tools-menu"
                :class="{ active: isAiMenuOpen }"
                @click="isAiMenuOpen = !isAiMenuOpen"
                title="AI Tools & Artifacts"
              >
                <Sparkles :size="14" class="text-primary" />
                <span>AI Tools</span>
                <ChevronDown :size="13" class="menu-chevron" :class="{ 'rotate-180': isAiMenuOpen }" />
              </button>

              <div v-if="isAiMenuOpen" class="ai-dropdown-menu animate-fade-in">
                <button
                  type="button"
                  class="ai-menu-item"
                  @click="openMatchAssessmentModal"
                >
                  <div class="ai-item-left">
                    <Sparkles :size="14" class="text-primary" />
                    <span class="ai-item-name">Match Assessment</span>
                  </div>
                  <span
                    v-if="appStore.selectedApplication.match_score !== null || appStore.selectedApplication.match_analysis_payload"
                    class="badge badge-sm badge-primary"
                  >
                    {{ getFitScores(appStore.selectedApplication).aiScore !== null ? Math.round(getFitScores(appStore.selectedApplication).aiScore) + '%' : (appStore.selectedApplication.match_score + '%') }}
                  </span>
                </button>

                <button
                  type="button"
                  class="ai-menu-item"
                  @click="openFormQAModal"
                >
                  <div class="ai-item-left">
                    <HelpCircle :size="14" class="text-primary" />
                    <span class="ai-item-name">Application Form Q&amp;A</span>
                  </div>
                </button>

                <button
                  type="button"
                  class="ai-menu-item"
                  @click="openCoverLetterModal"
                >
                  <div class="ai-item-left">
                    <FileText :size="14" class="text-primary" />
                    <span class="ai-item-name">Cover Letter Generator</span>
                  </div>
                </button>
              </div>
            </div>
          </div>

          <!-- Drawer Body Content -->
          <div class="drawer-body">
            <!-- TAB 1: TIMELINE -->
            <div v-if="activeTab === 'timeline'" class="timeline-tab-content">
              <div class="timeline-action-header">
                <div class="timeline-header-meta">
                  <span class="timeline-header-title">Timeline Events</span>
                  <span class="timeline-count-chip">{{ appStore.selectedApplication.events?.length || 0 }}</span>
                </div>

                <div class="timeline-action-btns">
                  <!-- Offer Quick Update Button -->
                  <button
                    v-if="appStore.selectedApplication.status === 'OFFER'"
                    class="btn btn-warning btn-sm btn-offer-quick"
                    @click="openTransitionModal('OFFER')"
                    title="Update offer package and decision deadline"
                  >
                    <Award :size="13" />
                    <span>Update Offer</span>
                  </button>
                  <!-- Log Activity button -->
                  <button class="btn btn-secondary btn-sm" @click="openLogActivity" title="Log custom activity or note">
                    <Plus :size="13" />
                    <span>Log Activity</span>
                  </button>
                </div>
              </div>

              <div class="timeline-stream">
                <div
                  v-for="(event, idx) in appStore.selectedApplication.events || []"
                  :key="event.id || idx"
                  class="timeline-item"
                >
                  <div class="timeline-bullet"></div>
                  <div class="timeline-card">
                    <div class="event-header">
                      <div class="event-type-group">
                        <span class="badge" :class="`badge-${(event.email_status_after_event || 'applied').toLowerCase()}`">
                          {{ event.email_event_type }}
                        </span>
                        <span v-if="event.email_sender_name || event.email_sender" class="event-sender">
                          {{ event.email_sender_name || event.email_sender }}
                        </span>
                      </div>
                      <div class="event-header-right">
                        <span class="event-date">{{ event.raw_payload?.temporal?.version === 2 ? formatEmailInstant(event.email_received_at || event.created_at) : formatDate(event.email_received_at || event.created_at) }}</span>
                        <button
                          v-if="event.id && isEmailEvent(event)"
                          class="btn-staging-event"
                          title="Unlink and move to Staging Queue"
                          :disabled="isMovingEventId === event.id || deletingEventId === event.id"
                          @click.stop="handleMoveEventToStaging(event)"
                        >
                          <Loader2 v-if="isMovingEventId === event.id" class="animate-spin" :size="12" />
                          <Inbox v-else :size="12" />
                        </button>
                        <button
                          v-if="event.id"
                          class="btn-delete-event"
                          title="Delete this event"
                          :disabled="deletingEventId === event.id || isMovingEventId === event.id"
                          @click.stop="handleDeleteEvent(event)"
                        >
                          <Loader2 v-if="deletingEventId === event.id" class="animate-spin" :size="12" />
                          <Trash2 v-else :size="12" />
                        </button>
                      </div>
                    </div>

                    <div v-if="event.email_subject" class="event-subject">
                      {{ event.email_subject }}
                    </div>

                    <div v-if="shouldShowEventSummary(event) && getCleanedEventSummary(event)" class="event-summary">
                      {{ getCleanedEventSummary(event) }}
                    </div>

                    <div v-if="event.raw_payload?.temporal?.version === 2" class="event-summary">
                      <p v-if="event.raw_payload.schedule_state === 'confirmed'">Confirmed by calendar invite: {{ formatEmailInstant(event.raw_payload.scheduled_at) }}</p>
                      <p v-if="event.raw_payload.schedule_state === 'cancelled'">Calendar meeting cancelled</p>
                      <p v-if="event.raw_payload.temporal.meeting_proposal">Proposed meeting: {{ event.raw_payload.temporal.meeting_proposal }}</p>
                      <p v-if="event.raw_payload.temporal.deadline?.date">Task deadline: {{ event.raw_payload.temporal.deadline.date }}</p>
                      <p v-if="event.raw_payload.temporal.deadline?.at">Task deadline: {{ formatEmailInstant(event.raw_payload.temporal.deadline.at) }}</p>
                      <p v-if="event.raw_payload.calendar">Original calendar time: {{ event.raw_payload.calendar.start }} {{ event.raw_payload.calendar.timezone }}</p>
                      <p v-if="event.raw_payload.temporal.issues?.length" role="status">Time requires review: {{ event.raw_payload.temporal.issues.join(', ') }}</p>
                    </div>
                    <!-- Recorded Notes Pill / Card -->
                    <div v-if="event.raw_payload?.notes" class="event-notes-card">
                      <div class="notes-header">
                        <div class="notes-header-left">
                          <FileText :size="12" class="text-primary" />
                          <span>Note / Context</span>
                        </div>
                        <button
                          v-if="editingNoteEventId !== event.id"
                          type="button"
                          class="btn-edit-note"
                          title="Edit note"
                          @click.stop="startEditingEventNote(event)"
                        >
                          <Edit2 :size="11" />
                        </button>
                      </div>
                      <div v-if="editingNoteEventId === event.id" class="note-inline-editor">
                        <textarea
                          v-model="editingNoteText"
                          rows="3"
                          class="note-edit-textarea"
                          placeholder="Update note... (Markdown supported)"
                          @keydown.esc.stop="cancelEditingEventNote"
                          @keydown.ctrl.enter.stop="saveEditingEventNote(event)"
                          @keydown.meta.enter.stop="saveEditingEventNote(event)"
                        ></textarea>
                        <div class="note-edit-actions">
                          <button
                            type="button"
                            class="btn btn-primary btn-xs"
                            :disabled="isSavingNote"
                            @click.stop="saveEditingEventNote(event)"
                          >
                            <Loader2 v-if="isSavingNote" :size="11" class="animate-spin" />
                            <Check v-else :size="11" />
                            <span>Save</span>
                          </button>
                          <button
                            type="button"
                            class="btn btn-secondary btn-xs"
                            :disabled="isSavingNote"
                            @click.stop="cancelEditingEventNote"
                          >
                            <X :size="11" />
                            <span>Cancel</span>
                          </button>
                        </div>
                      </div>
                      <div
                        v-else
                        class="notes-body"
                        v-html="renderChatMarkdown(event.raw_payload.notes)"
                      ></div>
                    </div>

                    <div v-if="event.email_action_required" class="event-action-required">
                      <AlertCircle :size="14" />
                      <span>Action Required: {{ event.email_action || 'Pending response' }}</span>
                    </div>

                    <!-- View Email & Staging Actions -->
                    <div
                      v-if="isEmailEvent(event)"
                      class="event-email-action-row"
                    >
                      <button
                        class="btn-timeline-email"
                        title="Open and read email communication with interactive links"
                        @click="openEmailViewer(event)"
                      >
                        <Mail :size="12" />
                        <span>View Email</span>
                        <ExternalLink :size="11" class="btn-ext-icon" />
                      </button>
                      <button
                        class="btn-timeline-staging"
                        title="Unlink this email from this application and move back to Staging Queue for re-triaging"
                        :disabled="isMovingEventId === event.id"
                        @click.stop="handleMoveEventToStaging(event)"
                      >
                        <Loader2 v-if="isMovingEventId === event.id" class="animate-spin" :size="12" />
                        <Inbox v-else :size="12" />
                        <span>Move to Staging</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  v-if="!appStore.selectedApplication.events?.length"
                  class="empty-state"
                >
                  No timeline events recorded yet.
                </div>
              </div>
            </div>

            <!-- 2. JOB SPEC (Pure Structured Job Details) -->
            <div v-else-if="activeTab === 'job_spec'" class="job-spec-panel">
              <!-- 2a. Generation In-Progress State -->
              <div v-if="isAnalyzingSpec" class="state-container generating-state animate-fade-in">
                <div class="pulse-glow-ring">
                  <Sparkles :size="36" class="text-primary animate-pulse" />
                </div>
                <h3 class="generating-title">Analyzing Job Specification &amp; Fit</h3>
                <p class="generating-desc">
                  AI agent is extracting requirements, skills, compensation signals, and evaluating candidate match...
                </p>
                <div class="generating-steps">
                  <div
                    class="gen-step"
                    :class="{
                      complete: ['EXTRACTING', 'ASSESSING', 'SAVING', 'COMPLETE'].includes(specAnalysisStage),
                      active: specAnalysisStage === 'FETCHING' || specAnalysisStage === 'QUEUED',
                    }"
                  >
                    <Check v-if="['EXTRACTING', 'ASSESSING', 'SAVING', 'COMPLETE'].includes(specAnalysisStage)" :size="14" />
                    <Loader2 v-else-if="specAnalysisStage === 'FETCHING' || specAnalysisStage === 'QUEUED'" :size="14" class="animate-spin" />
                    <Globe v-else :size="14" />
                    <span>Fetching job posting content</span>
                  </div>
                  <div
                    class="gen-step"
                    :class="{
                      complete: ['ASSESSING', 'SAVING', 'COMPLETE'].includes(specAnalysisStage),
                      active: specAnalysisStage === 'EXTRACTING',
                      pending: ['FETCHING', 'QUEUED'].includes(specAnalysisStage),
                    }"
                  >
                    <Check v-if="['ASSESSING', 'SAVING', 'COMPLETE'].includes(specAnalysisStage)" :size="14" />
                    <Loader2 v-else-if="specAnalysisStage === 'EXTRACTING'" :size="14" class="animate-spin" />
                    <Layers v-else :size="14" />
                    <span>Extracting structured spec, role signals &amp; skills</span>
                  </div>
                  <div
                    class="gen-step"
                    :class="{
                      complete: ['SAVING', 'COMPLETE'].includes(specAnalysisStage),
                      active: specAnalysisStage === 'ASSESSING',
                      pending: ['FETCHING', 'EXTRACTING', 'QUEUED'].includes(specAnalysisStage),
                    }"
                  >
                    <Check v-if="['SAVING', 'COMPLETE'].includes(specAnalysisStage)" :size="14" />
                    <Loader2 v-else-if="specAnalysisStage === 'ASSESSING'" :size="14" class="animate-spin" />
                    <Sparkles v-else :size="14" />
                    <span>Evaluating candidate fit &amp; match report</span>
                  </div>
                  <div
                    class="gen-step"
                    :class="{
                      complete: specAnalysisStage === 'COMPLETE',
                      active: specAnalysisStage === 'SAVING',
                      pending: ['FETCHING', 'EXTRACTING', 'ASSESSING', 'QUEUED'].includes(specAnalysisStage),
                    }"
                  >
                    <Check v-if="specAnalysisStage === 'COMPLETE'" :size="14" />
                    <Loader2 v-else-if="specAnalysisStage === 'SAVING'" :size="14" class="animate-spin" />
                    <CheckCircle2 v-else :size="14" />
                    <span>Finalizing application records</span>
                  </div>
                </div>
              </div>

              <!-- 2b. Has Job Spec Data -->
              <div v-else-if="hasJobSpecData" class="spec-container">
                <!-- Overview Metadata Cards -->
                <div class="spec-grid">
                  <!-- Compensation Card -->
                  <div class="spec-card" :class="{ 'is-editing': isEditingComp }">
                    <Banknote :size="16" class="spec-icon" />
                    <div class="spec-card-body">
                      <div class="spec-card-header">
                        <div class="spec-label">Compensation</div>
                        <button
                          v-if="!isEditingComp"
                          class="btn-card-edit"
                          title="Edit Compensation"
                          @click="startEditComp"
                        >
                          <Edit2 :size="12" />
                        </button>
                      </div>

                      <div v-if="!isEditingComp" class="spec-val">
                        {{ formatJobSpecCompensation(appStore.selectedApplication) }}
                      </div>

                      <div v-else class="spec-inline-edit-form">
                        <div class="salary-edit-inputs">
                          <input
                            v-model.number="compEditForm.salary_min"
                            type="number"
                            placeholder="Min"
                            class="edit-input-field spec-edit-input"
                            :disabled="isSavingComp"
                            @keyup.enter="saveEditComp"
                            @keyup.esc="cancelEditComp"
                          />
                          <span class="salary-dash">–</span>
                          <input
                            v-model.number="compEditForm.salary_max"
                            type="number"
                            placeholder="Max"
                            class="edit-input-field spec-edit-input"
                            :disabled="isSavingComp"
                            @keyup.enter="saveEditComp"
                            @keyup.esc="cancelEditComp"
                          />
                          <select
                            v-model="compEditForm.currency"
                            class="edit-input-field spec-edit-select"
                            :disabled="isSavingComp"
                          >
                            <option
                              v-for="c in uiStore.SUPPORTED_CURRENCIES"
                              :key="c.code"
                              :value="c.code"
                            >
                              {{ c.code }} ({{ c.symbol }})
                            </option>
                          </select>
                        </div>
                        <div class="spec-edit-actions">
                          <button
                            class="btn btn-primary btn-xs"
                            :disabled="isSavingComp"
                            title="Save"
                            @click="saveEditComp"
                          >
                            <Loader2 v-if="isSavingComp" class="animate-spin" :size="11" />
                            <Check v-else :size="11" />
                            <span>Save</span>
                          </button>
                          <button
                            class="btn btn-secondary btn-xs"
                            :disabled="isSavingComp"
                            title="Cancel"
                            @click="cancelEditComp"
                          >
                            <X :size="11" />
                            <span>Cancel</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Location & Workplace Card -->
                  <div class="spec-card" :class="{ 'is-editing': isEditingLocation }">
                    <MapPin :size="16" class="spec-icon" />
                    <div class="spec-card-body">
                      <div class="spec-card-header">
                        <div class="spec-label">Location &amp; Workplace</div>
                        <button
                          v-if="!isEditingLocation"
                          class="btn-card-edit"
                          title="Edit Location & Workplace"
                          @click="startEditLocation"
                        >
                          <Edit2 :size="12" />
                        </button>
                      </div>

                      <div v-if="!isEditingLocation" class="spec-val">
                        {{ formatJobSpecLocation(appStore.selectedApplication) }}
                      </div>

                      <div v-else class="spec-inline-edit-form">
                        <div class="location-edit-inputs">
                          <input
                            v-model="locationEditForm.location"
                            type="text"
                            placeholder="Location (e.g. Lisbon, Remote)"
                            class="edit-input-field spec-edit-input"
                            :disabled="isSavingLocation"
                            @keyup.enter="saveEditLocation"
                            @keyup.esc="cancelEditLocation"
                          />
                          <select
                            v-model="locationEditForm.work_model"
                            class="edit-input-field spec-edit-select"
                            :disabled="isSavingLocation"
                          >
                            <option value="">Select Work Model...</option>
                            <option value="Remote">Remote</option>
                            <option value="Hybrid">Hybrid</option>
                            <option value="On-site">On-site</option>
                          </select>
                        </div>
                        <div class="spec-edit-actions">
                          <button
                            class="btn btn-primary btn-xs"
                            :disabled="isSavingLocation"
                            title="Save"
                            @click="saveEditLocation"
                          >
                            <Loader2 v-if="isSavingLocation" class="animate-spin" :size="11" />
                            <Check v-else :size="11" />
                            <span>Save</span>
                          </button>
                          <button
                            class="btn btn-secondary btn-xs"
                            :disabled="isSavingLocation"
                            title="Cancel"
                            @click="cancelEditLocation"
                          >
                            <X :size="11" />
                            <span>Cancel</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Company Context / Why Hiring -->
                <div v-if="structuredSpec?.why_hiring" class="spec-block why-hiring-box">
                  <div class="spec-block-title">
                    <Building2 :size="15" class="text-primary" />
                    <span>Why They Are Hiring</span>
                  </div>
                  <p class="spec-block-text">{{ structuredSpec.why_hiring }}</p>
                </div>

                <!-- Deliverables / What You Will Build -->
                <div v-if="structuredSpec?.what_you_will_build" class="spec-block build-box">
                  <div class="spec-block-title">
                    <Target :size="15" class="text-primary" />
                    <span>What You Will Build</span>
                  </div>
                  <p class="spec-block-text">{{ structuredSpec.what_you_will_build }}</p>
                </div>

                <!-- Responsibilities -->
                <div v-if="structuredSpec?.responsibilities?.length" class="spec-block">
                  <div class="spec-block-title">
                    <Briefcase :size="15" class="text-primary" />
                    <span>Core Responsibilities</span>
                  </div>
                  <ul class="spec-list">
                    <li v-for="(resp, idx) in structuredSpec.responsibilities" :key="idx" class="spec-list-item">
                      <span class="bullet-dot"></span>
                      <span>{{ resp }}</span>
                    </li>
                  </ul>
                </div>

                <!-- Requirements & Qualifications -->
                <div v-if="structuredSpec?.requirements?.length" class="spec-block">
                  <div class="spec-block-title">
                    <ListChecks :size="15" class="text-primary" />
                    <span>Requirements &amp; Qualifications</span>
                  </div>
                  <ul class="spec-list">
                    <li v-for="(req, idx) in structuredSpec.requirements" :key="idx" class="spec-list-item">
                      <span class="bullet-dot"></span>
                      <span>{{ req }}</span>
                    </li>
                  </ul>
                </div>

                <!-- Extracted Skills Badges -->
                <div
                  v-if="(structuredSpec?.extracted_skills || appStore.selectedApplication.job_posting?.required_skills)?.length"
                  class="skills-box"
                >
                  <div class="skills-title">Technical Skills &amp; Competencies</div>
                  <div class="skills-tags">
                    <span
                      v-for="skill in (structuredSpec?.extracted_skills || appStore.selectedApplication.job_posting.required_skills)"
                      :key="skill"
                      class="skill-tag"
                    >
                      {{ skill }}
                    </span>
                  </div>
                </div>

                <!-- Fallback or Full Markdown Description -->
                <div v-if="!structuredSpec && parsedJobSpecSections.length > 0" class="job-structured-spec">
                  <div v-for="(sec, idx) in parsedJobSpecSections" :key="idx" class="job-spec-section">
                    <h3 class="job-spec-header">{{ sec.title }}</h3>
                    <div class="job-spec-body" v-html="renderMarkdownText(sec.content)"></div>
                  </div>
                </div>

                <!-- Re-analyze / Update Spec Section at Bottom -->
                <div class="spec-reanalyze-section">
                  <button
                    v-if="!showReanalyzeForm"
                    class="btn btn-ghost btn-sm text-secondary reanalyze-trigger-btn"
                    @click="showReanalyzeForm = true"
                  >
                    <RotateCcw :size="13" />
                    <span>Re-analyze / Update Job Spec</span>
                  </button>

                  <div v-else class="reanalyze-form-card animate-fade-in">
                    <div class="reanalyze-header">
                      <div class="reanalyze-title">
                        <RotateCcw :size="14" class="text-primary" />
                        <span>Update Job Spec &amp; Re-analyze</span>
                      </div>
                      <button class="btn-icon btn-sm" @click="showReanalyzeForm = false" title="Cancel">
                        <X :size="14" />
                      </button>
                    </div>

                    <div class="form-group">
                      <label class="input-label">
                        <Globe :size="12" />
                        <span>Job Posting URL</span>
                      </label>
                      <input
                        v-model="specForm.job_url"
                        type="url"
                        placeholder="https://jobs.example.com/..."
                        class="form-input form-input-sm"
                        :disabled="isAnalyzingSpec"
                      />
                    </div>

                    <div class="form-group">
                      <label class="input-label">
                        <FileText :size="12" />
                        <span>Job Description Text</span>
                      </label>
                      <textarea
                        v-model="specForm.raw_description"
                        rows="4"
                        placeholder="Paste updated job description markdown or text..."
                        class="form-textarea form-textarea-sm"
                        :disabled="isAnalyzingSpec"
                      ></textarea>
                    </div>

                    <div class="reanalyze-actions">
                      <button
                        class="btn btn-primary btn-sm"
                        :disabled="isAnalyzingSpec || (!specForm.job_url.trim() && !specForm.raw_description.trim())"
                        @click="handleAnalyzeSpec"
                      >
                        <Sparkles :size="13" />
                        <span>Re-generate Spec &amp; Assessment</span>
                      </button>
                      <button
                        class="btn btn-secondary btn-sm"
                        @click="showReanalyzeForm = false"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 2c. Empty State Intake Form -->
              <div v-else class="spec-intake-card animate-fade-in">
                <div class="spec-intake-header">
                  <div class="spec-intake-icon-wrap">
                    <Sparkles :size="24" class="text-primary" />
                  </div>
                  <div class="spec-intake-text">
                    <h3 class="spec-intake-title">No Job Specification Available</h3>
                    <p class="spec-intake-desc">
                      Provide the job posting URL or paste the job description below to extract structured requirements, compensation, and generate your candidate fit assessment.
                    </p>
                  </div>
                </div>

                <div class="spec-form">
                  <div class="form-group">
                    <label class="input-label">
                      <Globe :size="13" />
                      <span>Job Posting URL</span>
                    </label>
                    <input
                      v-model="specForm.job_url"
                      type="url"
                      placeholder="https://jobs.lever.co/company/..."
                      class="form-input"
                      :disabled="isAnalyzingSpec"
                    />
                  </div>

                  <div class="form-group">
                    <label class="input-label">
                      <FileText :size="13" />
                      <span>Job Description Text (Optional if URL provided)</span>
                    </label>
                    <textarea
                      v-model="specForm.raw_description"
                      rows="5"
                      placeholder="Paste the full job posting description text here..."
                      class="form-textarea"
                      :disabled="isAnalyzingSpec"
                    ></textarea>
                  </div>

                  <div class="spec-form-actions">
                    <button
                      class="btn btn-primary"
                      :disabled="isAnalyzingSpec || (!specForm.job_url.trim() && !specForm.raw_description.trim())"
                      @click="handleAnalyzeSpec"
                    >
                      <Sparkles :size="14" />
                      <span>Generate Assessment &amp; Job Spec</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- 3. ACTION ITEMS -->
            <div v-else-if="activeTab === 'actions'" class="action-items-panel">
              <!-- Panel Header with Add Button -->
              <div class="panel-header-row">
                <span class="panel-header-title">Application Tasks</span>
                <button
                  class="btn btn-sm btn-secondary"
                  @click="showNewTaskForm = !showNewTaskForm"
                >
                  <Plus :size="13" />
                  <span>{{ showNewTaskForm ? 'Cancel' : 'Add Task' }}</span>
                </button>
              </div>

              <!-- Inline Task Creation Form -->
              <div v-if="showNewTaskForm" class="drawer-task-form">
                <div class="form-group">
                  <input
                    v-model="newDrawerTask.title"
                    type="text"
                    class="form-input form-input-sm"
                    placeholder="Task title (e.g. Prepare architecture notes, send follow-up...)"
                    @keyup.enter="handleCreateDrawerTask"
                  />
                </div>
                <div class="form-grid-2">
                  <select v-model="newDrawerTask.urgency" class="form-select form-select-sm">
                    <option value="HIGH">High Urgency</option>
                    <option value="MEDIUM">Medium Urgency</option>
                    <option value="LOW">Low Urgency</option>
                  </select>
                  <DateTimePicker
                    v-model="newDrawerTask.due_date"
                    type="datetime"
                    placeholder="Due date & time..."
                  />
                </div>
                <div class="form-actions-row">
                  <button
                    class="btn btn-sm btn-primary"
                    :disabled="isCreatingDrawerTask || !newDrawerTask.title.trim()"
                    @click="handleCreateDrawerTask"
                  >
                    <Loader2 v-if="isCreatingDrawerTask" class="animate-spin" :size="13" />
                    <span>Save Task</span>
                  </button>
                </div>
              </div>

              <!-- Task Cards List -->
              <div
                v-for="action in appStore.selectedApplication.action_items || []"
                :key="action.id"
                class="action-item-card"
                :class="{ 'is-completed': action.status === 'COMPLETED' }"
              >
                <!-- Complete Checkbox -->
                <button
                  class="drawer-checkbox-btn"
                  @click="handleToggleDrawerTask(action)"
                  title="Toggle completion"
                >
                  <CheckSquare v-if="action.status === 'COMPLETED'" :size="18" class="text-primary" />
                  <Square v-else :size="18" class="text-muted" />
                </button>

                <div class="drawer-task-info">
                  <div class="action-header">
                    <span
                      class="urgency-badge"
                      :class="`urgency-${action.urgency?.toLowerCase() || 'medium'}`"
                    >
                      {{ action.urgency || 'MEDIUM' }}
                    </span>
                    <span class="action-status">{{ action.status }}</span>
                  </div>
                  <div class="action-title" :class="{ completed: action.status === 'COMPLETED' }">
                    {{ action.title }}
                  </div>
                  <div v-if="action.due_date" class="action-due">
                    <Calendar :size="12" />
                    <span>Due: {{ action.temporal_metadata?.version === 2 ? formatEmailInstant(action.due_date) : formatDate(action.due_date) }}</span>
                  </div>
                </div>

                <button
                  class="btn-icon text-danger"
                  @click="handleDeleteDrawerTask(action.id)"
                  title="Delete task"
                >
                  <Trash2 :size="13" />
                </button>
              </div>

              <div
                v-if="!appStore.selectedApplication.action_items?.length && !showNewTaskForm"
                class="empty-state"
              >
                No action items recorded for this application. Click "Add Task" above to create one.
              </div>
            </div>


            <!-- 4. INTERVIEW PREPARATION GUIDE TAB -->
            <div v-if="activeTab === 'guide'" class="guide-tab-panel animate-fade-in">

              <!-- GENERATION RUNNING STATE (AGGREGATE PROGRESS BAR) -->
              <div v-if="isGenerating" class="state-container generating-state">
                <div class="pulse-glow-ring">
                  <Sparkles :size="36" class="text-primary animate-pulse" />
                </div>
                <h3 class="generating-title">
                  Generating interview guide: {{ progressCompleted }} of {{ progressTotal }} sections completed ({{ progressPercent }}%)
                </h3>
                <p class="generating-desc">
                  {{ currentStepName || 'LangGraph agent is cross-referencing your CV skills and formulating tailored STAR defenses...' }}
                </p>
                <div class="guide-aggregate-progress-wrap">
                  <div class="progress-bar-track">
                    <div
                      class="progress-bar-fill"
                      :style="{ width: `${Math.min(100, Math.max(5, progressPercent))}%` }"
                    ></div>
                  </div>
                </div>
              </div>

              <!-- CONFIGURATION PANEL (If no guide or user clicked Re-configure) -->
              <div v-else-if="showConfigPanel" class="config-panel animate-fade-in">
                <div class="config-card">
                  <div class="config-header">
                    <div class="config-title">
                      <Sparkles :size="16" class="text-primary" />
                      <span>Configure Guide Generation</span>
                    </div>
                    <button
                      v-if="appStore.selectedApplication.interview_guide_html"
                      class="btn btn-ghost btn-xs text-secondary"
                      @click="showConfigPanel = false"
                    >
                      Back to Generated Guide
                    </button>
                  </div>

                  <!-- Language & Target Controls -->
                  <div class="config-grid">
                    <div class="input-group">
                      <label class="input-label">
                        <Globe :size="13" />
                        <span>Output Language</span>
                      </label>
                      <select v-model="selectedLanguage" class="form-input">
                        <option v-for="lang in LANGUAGES" :key="lang.code" :value="lang.code">
                          {{ lang.label }}
                        </option>
                      </select>
                    </div>
                  </div>

                  <!-- Company Intelligence Section -->
                  <div class="company-research-card">
                    <div class="research-card-header">
                      <div class="research-header-left">
                        <Globe :size="14" class="text-primary" />
                        <span class="research-card-title">Live Company Research</span>
                        <label class="research-toggle-label">
                          <input type="checkbox" v-model="includeCompanyResearch" />
                          <span>Include in generation</span>
                        </label>
                      </div>
                      <div class="research-header-right">
                        <button
                          type="button"
                          class="btn-refresh-research"
                          :disabled="isRefreshingResearch"
                          @click="handleRefreshCompanyResearch"
                          title="Refresh research from web"
                        >
                          <Loader2 v-if="isRefreshingResearch" :size="12" class="animate-spin" />
                          <RefreshCw v-else :size="12" />
                          <span>{{ isRefreshingResearch ? 'Researching...' : 'Refresh from Web' }}</span>
                        </button>
                        <button
                          type="button"
                          class="btn-toggle-expand"
                          @click="isResearchExpanded = !isResearchExpanded"
                        >
                          {{ isResearchExpanded ? 'Hide Details' : 'Preview & Edit' }}
                        </button>
                      </div>
                    </div>

                    <!-- Expandable Research Editor -->
                    <div v-if="isResearchExpanded && includeCompanyResearch" class="research-card-body">
                      <div v-if="companyResearch" class="research-fields-grid">
                        <div class="research-field">
                          <label class="form-label text-xs">Mission & Focus</label>
                          <textarea
                            v-model="companyResearch.summary"
                            rows="2"
                            class="form-input form-input-sm"
                            placeholder="What does the company build and value..."
                          ></textarea>
                        </div>
                        <div class="research-field">
                          <label class="form-label text-xs">Engineering Culture</label>
                          <textarea
                            v-model="companyResearch.engineering_culture"
                            rows="2"
                            class="form-input form-input-sm"
                            placeholder="Engineering culture, tech stack focus..."
                          ></textarea>
                        </div>
                        <div class="research-field">
                          <label class="form-label text-xs">Recent Initiatives</label>
                          <textarea
                            v-model="companyResearch.recent_initiatives"
                            rows="2"
                            class="form-input form-input-sm"
                            placeholder="Recent product launches, open source..."
                          ></textarea>
                        </div>
                        <div v-if="companyResearch.sources?.length" class="research-sources">
                          <span class="text-xs text-muted">Sources:</span>
                          <a
                            v-for="(src, idx) in companyResearch.sources"
                            :key="idx"
                            :href="src"
                            target="_blank"
                            class="source-link"
                          >
                            <ExternalLink :size="10" />
                            <span>{{ src }}</span>
                          </a>
                        </div>
                      </div>
                      <div v-else class="research-empty-state">
                        <p class="text-xs text-muted">No cached research found for this company yet. Click <strong>Refresh from Web</strong> to fetch live context.</p>
                      </div>
                    </div>
                  </div>

                  <!-- Modular Section Checkboxes -->
                  <div class="sections-picker-group">
                    <div class="sections-picker-header">
                      <label class="input-label">Select Guide Modules ({{ selectedSections.length }}/{{ ALL_SECTIONS.length }})</label>
                      <button type="button" class="btn-text-link" @click="selectAllSections">
                        Select All
                      </button>
                    </div>

                    <div class="sections-grid">
                      <div
                        v-for="sec in ALL_SECTIONS"
                        :key="sec.id"
                        class="section-checkbox-card"
                        :class="{ active: selectedSections.includes(sec.id) }"
                        @click="toggleSection(sec.id)"
                      >
                        <div class="checkbox-indicator">
                          <Check v-if="selectedSections.includes(sec.id)" :size="12" />
                        </div>
                        <div class="section-info">
                          <span class="sec-label">{{ sec.label }}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <!-- Generate Button -->
                  <div class="config-actions">
                    <button
                      class="btn btn-primary btn-generate"
                      :disabled="selectedSections.length === 0"
                      @click="handleGenerateGuide"
                    >
                      <Sparkles :size="16" />
                      <span>{{ appStore.selectedApplication.interview_guide_html ? 'Regenerate Interview Guide' : 'Generate Interview Guide' }}</span>
                    </button>
                  </div>
                </div>
              </div>

              <!-- GUIDE READER (When guide exists) -->
              <div v-else-if="appStore.selectedApplication.interview_guide_html" class="guide-empty-state animate-fade-in">
                <div class="guide-empty-icon" style="background-color: var(--status-offer-bg); color: var(--status-offer-text); border-color: var(--status-offer-border);">
                  <BookOpen :size="32" />
                </div>
                <h4 class="guide-empty-title">Interview Guide is Ready</h4>
                <div class="guide-meta-left" style="margin-bottom: 8px;">
                    <span class="guide-lang-badge">
                      <Globe :size="12" />
                      <span>{{ appStore.selectedApplication.interview_guide_language?.toUpperCase() || 'EN' }}</span>
                    </span>
                    <span v-if="appStore.selectedApplication.interview_guide_generated_at" class="guide-meta-time">
                      Generated {{ formatDate(appStore.selectedApplication.interview_guide_generated_at) }}
                    </span>
                </div>
                <p class="guide-empty-desc">
                  Your tactical interview playbook is ready. Open it in the full reader to view, print, or copy the content.
                </p>
                <div class="guide-meta-actions" style="display: flex; gap: 8px; margin-top: 8px;">
                  <button
                    class="btn btn-primary"
                    @click="isReaderModalOpen = true"
                  >
                    <BookOpen :size="15" />
                    <span>Open Full Reader</span>
                  </button>
                  <button
                    class="btn btn-secondary"
                    @click="router.push(`/chat?appId=${appStore.selectedApplication.id}&mock=true`)"
                  >
                    <Sparkles :size="15" />
                    <span>Practice Interview</span>
                  </button>
                  <button
                    class="btn btn-secondary"
                    title="Re-configure or regenerate"
                    @click="showConfigPanel = true"
                  >
                    <RotateCcw :size="15" />
                    <span>Regenerate</span>
                  </button>
                </div>
              </div>

              <!-- Empty State / No Guide Yet -->
              <div v-else class="guide-empty-state">
                <div class="guide-empty-icon">
                  <BookOpen :size="32" class="text-primary" />
                </div>
                <h4 class="guide-empty-title">Interview Prep Guide</h4>
                <p class="guide-empty-desc">
                  Generate an AI-powered tactical interview playbook cross-referencing your candidate profile, role spec, and company signals.
                </p>
                <button
                  class="btn btn-primary"
                  @click="showConfigPanel = true"
                >
                  <Sparkles :size="15" />
                  <span>Configure & Generate</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      </div>
    </Transition>
  </div>

  <!-- TRANSITION POPUP MODAL -->
  <Transition name="fade">
    <div v-if="showTransitionModal" class="inner-modal-backdrop" @click.self="showTransitionModal = false">
      <div class="inner-modal-box">
        <div class="inner-modal-header">
          <div class="inner-modal-title">
            <span>{{ getTransitionModalTitle() }}</span>
          </div>
          <button class="btn-close" @click="showTransitionModal = false">
            <X :size="16" />
          </button>
        </div>

        <div class="inner-modal-body">
          <!-- Interview Stage & Schedule -->
          <div v-if="transitionTargetStatus === 'TECHNICAL_INTERVIEW'" class="form-group-stack">
            <div class="form-group">
              <label class="form-label">Interview Phase / Sub-Stage</label>
              <select v-model="transitionForm.interview_stage" class="form-select">
                <option v-for="stage in INTERVIEW_STAGES" :key="stage" :value="stage">
                  {{ stage }}
                </option>
              </select>
            </div>

            <div
              v-if="transitionForm.interview_stage !== 'Task Completed / Awaiting Response'"
              class="form-group"
            >
              <label class="form-label">Scheduled Date & Time (Optional)</label>
              <DateTimePicker
                v-model="transitionForm.scheduled_at"
                type="datetime"
                placeholder="Select scheduled date & time..."
              />
            </div>
            <div v-else class="stage-info-banner">
              <CheckCircle2 :size="15" class="info-icon" />
              <span>Marking as completed will clear scheduled dates and resolve pending action items for this application.</span>
            </div>
          </div>

          <!-- Offer Compensation & Deadlines -->
          <div v-if="transitionTargetStatus === 'OFFER'" class="form-group-stack offer-form-box">
            <div class="stage-section-header">
              <div class="stage-section-icon offer-icon">
                <Award :size="16" />
              </div>
              <div class="stage-section-text">
                <span class="stage-section-title">Offer Package Details</span>
                <span class="stage-section-sub">Record compensation package and decision timelines.</span>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Offered Compensation / Annual Base</label>
              <div class="salary-input-group">
                <div class="currency-prefix-box">
                  <DollarSign :size="14" class="text-muted" />
                </div>
                <input
                  v-model="transitionForm.offered_salary"
                  type="number"
                  placeholder="e.g. 185000"
                  class="form-input salary-input"
                />
                <select v-model="transitionForm.currency" class="form-select currency-select">
                  <option v-for="c in uiStore.SUPPORTED_CURRENCIES" :key="c.code" :value="c.code">
                    {{ c.code }} ({{ c.symbol }})
                  </option>
                </select>
              </div>
            </div>

            <div class="form-row-2">
              <div class="form-group">
                <label class="form-label">Offer Received Date</label>
                <DateTimePicker
                  v-model="transitionForm.offer_received_date"
                  type="date"
                  placeholder="Select received date..."
                />
              </div>

              <div class="form-group">
                <label class="form-label">Decision Deadline</label>
                <DateTimePicker
                  v-model="transitionForm.decision_deadline"
                  type="date"
                  placeholder="Select decision deadline..."
                />
              </div>
            </div>
          </div>

          <!-- Rejection Reason & Date -->
          <div v-if="transitionTargetStatus === 'REJECTED'" class="form-group-stack rejection-form-box">
            <div class="stage-section-header">
              <div class="stage-section-icon rejection-icon">
                <XCircle :size="16" />
              </div>
              <div class="stage-section-text">
                <span class="stage-section-title">Rejection Outcome</span>
                <span class="stage-section-sub">Record the outcome and reason for future analytics.</span>
              </div>
            </div>

            <div class="form-row-2">
              <div class="form-group">
                <label class="form-label">Rejection Notice Date</label>
                <DateTimePicker
                  v-model="transitionForm.rejection_date"
                  type="date"
                  placeholder="Select notice date..."
                />
              </div>

              <div class="form-group">
                <label class="form-label">Primary Rejection Reason</label>
                <select v-model="transitionForm.rejection_reason" class="form-select">
                  <option v-for="reason in REJECTION_REASONS" :key="reason" :value="reason">
                    {{ reason }}
                  </option>
                </select>
              </div>
            </div>

            <!-- Quick Reason Selection Chips -->
            <div class="quick-reasons-chips">
              <span class="chips-label">Quick select:</span>
              <button
                v-for="r in ['Resume / Initial Screen', 'Technical Round Fit', 'System Design / Culture Fit', 'Offer Declined by Candidate', 'Position Closed / Cancelled', 'Ghosted / No Response']"
                :key="r"
                type="button"
                class="reason-chip-btn"
                :class="{ active: transitionForm.rejection_reason === r }"
                @click="transitionForm.rejection_reason = r"
              >
                {{ r }}
              </button>
            </div>
          </div>

          <!-- HIRED Form -->
          <div v-if="transitionTargetStatus === 'HIRED'" class="form-group-stack">
            <div class="form-field">
              <label class="field-label">Notes (optional)</label>
              <textarea
                v-model="transitionForm.notes"
                class="field-textarea"
                rows="2"
                placeholder="e.g. Starting date, role confirmed..."
              ></textarea>
            </div>
          </div>

          <!-- WITHDRAWN Form -->
          <div v-if="transitionTargetStatus === 'WITHDRAWN'" class="form-group-stack">
            <div class="form-field">
              <label class="field-label">Reason for withdrawal (optional)</label>
              <textarea
                v-model="transitionForm.notes"
                class="field-textarea"
                rows="2"
                placeholder="e.g. Accepted another offer, role no longer relevant..."
              ></textarea>
            </div>
          </div>

          <!-- Optional Context / Notes -->
          <div class="form-group notes-form-group">
            <div class="notes-header-row">
              <label class="form-label notes-label">
                <FileText :size="13" class="text-primary" />
                <span>Additional Context / Notes (Optional)</span>
              </label>
              <span class="notes-char-count">{{ transitionForm.notes?.length || 0 }} chars</span>
            </div>
            <textarea
              v-model="transitionForm.notes"
              rows="3"
              placeholder="Add notes about feedback, interviewers, compensation details, or timeline context..."
              class="form-textarea"
            ></textarea>
          </div>
        </div>

        <div class="inner-modal-footer">
          <button class="btn btn-secondary" @click="showTransitionModal = false">Cancel</button>
          <button
            class="btn btn-primary"
            :disabled="isSubmittingTransition"
            @click="confirmTransitionSubmit"
          >
            <Loader2 v-if="isSubmittingTransition" class="animate-spin" :size="15" />
            <Send v-else :size="15" />
            <span>Update & Record Event</span>
          </button>
        </div>
      </div>
    </div>
  </Transition>

  <!-- DELETE CONFIRMATION MODAL -->
  <Transition name="fade">
    <div v-if="showDeleteConfirm" class="inner-modal-backdrop" @click.self="showDeleteConfirm = false">
      <div class="inner-modal-box modal-danger">
        <div class="inner-modal-header">
          <div class="inner-modal-title text-danger">
            <Trash2 :size="18" />
            <span>Delete Job Application?</span>
          </div>
          <button class="btn-close" @click="showDeleteConfirm = false">
            <X :size="16" />
          </button>
        </div>

        <div class="inner-modal-body">
          <p class="modal-warn-text">
            Are you sure you want to permanently delete the application for
            <strong>{{ appStore.selectedApplication?.position }}</strong> at
            <strong>{{ appStore.selectedApplication?.company?.name }}</strong>?
          </p>
          <p class="text-xs text-muted">
            This will permanently remove all associated timeline events, job postings, and action items from the database.
          </p>
        </div>

        <div class="inner-modal-footer">
          <button class="btn btn-secondary" @click="showDeleteConfirm = false">Cancel</button>
          <button
            class="btn btn-danger"
            :disabled="isDeleting"
            @click="handleDeleteApplication"
          >
            <Loader2 v-if="isDeleting" class="animate-spin" :size="15" />
            <Trash2 v-else :size="15" />
            <span>{{ isDeleting ? 'Deleting...' : 'Permanently Delete' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Transition>

  <InterviewReaderModal
    :is-open="isReaderModalOpen"
    :application-id="appStore.selectedApplication?.id"
    @close="isReaderModalOpen = false"
  />

  <LogActivityModal
    :is-open="isLogActivityModalOpen"
    :application-id="appStore.selectedApplication?.id"
    @close="isLogActivityModalOpen = false"
    @updated="onActivityLogged"
  />

  <PostHireModal
    :visible="showPostHireModal"
    :hired-application-id="lastHiredAppId || 0"
    @close="handlePostHireClose"
  />

  <!-- TIMELINE EVENT EMAIL VIEWER MODAL -->
  <Transition name="fade">
    <div
      v-if="viewingEmailEvent"
      class="email-viewer-modal-backdrop"
      @click.self="viewingEmailEvent = null"
    >
      <div class="email-viewer-modal-box animate-scale-up">
        <!-- Modal Header -->
        <div class="email-viewer-modal-header">
          <div class="email-viewer-header-meta">
            <div class="email-viewer-icon-wrap">
              <Mail v-if="isEmailEvent(viewingEmailEvent)" :size="18" class="text-primary" />
              <FileText v-else :size="18" class="text-primary" />
            </div>
            <div class="email-viewer-titles">
              <h3 class="email-viewer-subject">
                {{ viewingEmailEvent.email_subject || viewingEmailEvent.email_summary || viewingEmailEvent.email_event_type?.replace(/_/g, ' ') || 'Event Details' }}
              </h3>
              <div class="email-viewer-sub-meta">
                <span v-if="viewingEmailEvent.email_sender_name || viewingEmailEvent.email_sender" class="email-viewer-sender">
                  <strong>{{ viewingEmailEvent.email_sender_name || viewingEmailEvent.email_sender }}</strong>
                  <span v-if="viewingEmailEvent.email_sender_name && viewingEmailEvent.email_sender" class="email-viewer-addr">
                    &lt;{{ viewingEmailEvent.email_sender }}&gt;
                  </span>
                </span>
                <span v-else class="email-viewer-sender">
                  <strong>Source:</strong> {{ viewingEmailEvent.source_channel || 'System' }}
                </span>
                <span class="email-meta-dot">•</span>
                <span class="email-viewer-time">
                  {{ formatDate(viewingEmailEvent.email_received_at || viewingEmailEvent.created_at) }}
                </span>
              </div>
            </div>
          </div>

          <div class="email-viewer-header-actions">
            <!-- View Mode Switcher -->
            <div class="email-view-toggle">
              <button
                class="btn-toggle-view"
                :class="{ active: emailModalViewMode === 'formatted' }"
                @click="emailModalViewMode = 'formatted'"
              >
                Formatted
              </button>
              <button
                class="btn-toggle-view"
                :class="{ active: emailModalViewMode === 'raw' }"
                @click="emailModalViewMode = 'raw'"
              >
                Raw JSON
              </button>
            </div>

            <!-- Close Button -->
            <button
              class="btn-modal-close"
              title="Close preview"
              @click="viewingEmailEvent = null"
            >
              <X :size="18" />
            </button>
          </div>
        </div>

        <!-- Modal Body Content -->
        <div class="email-viewer-modal-body">
          <div v-if="emailModalViewMode === 'formatted'" class="email-viewer-formatted">
            <!-- Raw email body render if available -->
            <div
              v-if="viewingEmailEvent.email_raw_body"
              class="email-html-render"
              v-html="renderEmailBody(viewingEmailEvent.email_raw_body)"
            ></div>

            <!-- Event Summary & Notes fallback/supplement -->
            <div v-else class="event-details-formatted-wrap">
              <div v-if="viewingEmailEvent.email_summary" class="event-detail-summary-card">
                <div class="summary-card-label">Summary / Description</div>
                <div class="summary-card-text">{{ viewingEmailEvent.email_summary }}</div>
              </div>

              <div v-if="viewingEmailEvent.raw_payload?.notes" class="event-detail-notes-card">
                <div class="notes-card-label">
                  <FileText :size="13" class="text-primary" />
                  <span>Recorded Note</span>
                </div>
                <div class="notes-card-text">{{ viewingEmailEvent.raw_payload.notes }}</div>
              </div>

              <div
                v-if="viewingEmailEvent.raw_payload && Object.keys(formatDisplayPayload(viewingEmailEvent.raw_payload)).length > 0"
                class="event-detail-props-grid"
              >
                <div
                  v-for="(val, key) in formatDisplayPayload(viewingEmailEvent.raw_payload)"
                  :key="key"
                  class="event-prop-chip"
                >
                  <span class="prop-chip-name">{{ key }}:</span>
                  <span class="prop-chip-val">{{ val }}</span>
                </div>
              </div>
            </div>
          </div>

          <div v-else class="email-viewer-raw">
            <pre class="raw-code-block">{{ JSON.stringify(viewingEmailEvent, null, 2) }}</pre>
          </div>
        </div>

        <!-- Modal Footer -->
        <div class="email-viewer-modal-footer">
          <div class="email-viewer-footer-info">
            <span class="badge" :class="`badge-${(viewingEmailEvent.email_status_after_event || 'applied').toLowerCase()}`">
              {{ viewingEmailEvent.email_event_type }}
            </span>
            <span v-if="viewingEmailEvent.source_channel" class="email-source-chip">
              Source: {{ viewingEmailEvent.source_channel }}
            </span>
          </div>
          <button class="btn btn-secondary btn-sm" @click="viewingEmailEvent = null">
            Close
          </button>
        </div>
      </div>
    </div>
  </Transition>

  <MatchAnalysisModal
    :is-open="isMatchModalOpen"
    :application-id="appStore.selectedApplication?.id"
    @close="isMatchModalOpen = false"
  />

</template>

<style scoped>
.drawer-overlay-container {
  position: fixed;
  inset: 0;
  z-index: 400;
  display: flex;
  justify-content: flex-end;
  pointer-events: none;
}

.drawer-backdrop {
  position: fixed;
  inset: 0;
  background-color: var(--bg-backdrop);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  pointer-events: auto;
}

.drawer-panel {
  width: 100%;
  max-width: 680px;
  height: 100vh;
  background-color: var(--bg-surface);
  border-left: 1px solid var(--card-border);
  box-shadow: var(--shadow-xl);
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  position: relative;
  z-index: 401;
  pointer-events: auto;
}

.drawer-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 10px;
  color: var(--text-secondary);
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 24px;
  border-bottom: 1px solid var(--border-color);
}

.header-main {
  display: flex;
  align-items: center;
  gap: 14px;
}

.company-logo-btn {
  cursor: pointer;
  display: inline-flex;
  border-radius: var(--radius-md);
  transition: transform 0.15s ease, opacity 0.15s ease;
}

.company-logo-btn:hover {
  transform: scale(1.05);
  opacity: 0.9;
}

.company-badge-large {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-md);
  background-color: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  color: var(--primary);
}

.company-name {
  font-family: var(--font-heading);
  font-weight: var(--font-heading-weight);
  font-size: 18px;
  color: var(--text-main);
  line-height: 1.2;
}

.company-name.clickable {
  cursor: pointer;
  transition: color var(--transition-fast);
}

.company-name.clickable:hover {
  color: var(--primary);
  text-decoration: underline;
}

.title-with-edit {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn-edit-inline {
  background: transparent;
  border: 1px solid transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 3px 5px;
  border-radius: var(--radius-xs);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all var(--transition-fast);
  opacity: 0.7;
}

.btn-edit-inline:hover {
  opacity: 1;
  color: var(--primary);
  background-color: var(--primary-subtle);
  border-color: var(--primary-glow);
}

.position-with-edit {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}

.position-title {
  font-size: 14px;
  color: var(--text-secondary);
  cursor: pointer;
  transition: color var(--transition-fast);
}

.position-title:hover {
  color: var(--primary);
}

.company-domain-row {
  margin-top: 4px;
  display: flex;
  align-items: center;
}

.company-domain-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text-muted);
  text-decoration: none;
  transition: color var(--transition-fast);
  padding: 1px 4px;
  border-radius: var(--radius-xs);
}

.company-domain-link:hover {
  color: var(--primary);
  background-color: var(--primary-subtle);
}

.external-domain-icon {
  opacity: 0.6;
}

.btn-add-domain {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--text-muted);
  background: transparent;
  border: none;
  cursor: pointer;
  padding: 1px 4px;
  border-radius: var(--radius-xs);
  opacity: 0.7;
  transition: all var(--transition-fast);
}

.btn-add-domain:hover {
  opacity: 1;
  color: var(--primary);
  background-color: var(--primary-subtle);
}

.header-edit-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  max-width: 320px;
}

.edit-inputs-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.input-with-icon {
  position: relative;
  display: flex;
  align-items: center;
}

.input-globe-icon {
  position: absolute;
  left: 8px;
  color: var(--text-muted);
  pointer-events: none;
}

.edit-input-field {
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xs);
  padding: 4px 8px;
  font-size: 13px;
  color: var(--text-main);
  outline: none;
  transition: border-color var(--transition-fast);
  width: 100%;
}

.edit-input-domain {
  padding-left: 28px;
  font-size: 12px;
}

.edit-input-field:focus {
  border-color: var(--primary);
}

.edit-input-company {
  font-weight: 700;
  font-size: 15px;
}

.edit-actions-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}

.btn-xs {
  padding: 3px 8px;
  font-size: 11px;
  gap: 4px;
}

.status-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 8px;
  padding: 10px 24px;
  background-color: var(--bg-sidebar);
  border-bottom: 1px solid var(--border-color);
  font-size: 13px;
}

.status-control-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.status-control {
  display: flex;
  align-items: center;
  gap: 8px;
}

.status-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
}

.status-select {
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 600;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  cursor: pointer;
}

.status-select.status-applied { color: var(--status-applied-text); border-color: var(--status-applied-border); background-color: var(--status-applied-bg); }
.status-select.status-interview, .status-select.status-technical_interview { color: var(--status-interview-text); border-color: var(--status-interview-border); background-color: var(--status-interview-bg); }
.status-select.status-offer { color: var(--status-offer-text); border-color: var(--status-offer-border); background-color: var(--status-offer-bg); }
.status-select.status-rejected { color: var(--status-rejected-text); border-color: var(--status-rejected-border); background-color: var(--status-rejected-bg); }
.status-select.status-assessment { color: var(--status-assessment-text); border-color: var(--status-assessment-border); background-color: var(--status-assessment-bg); }

.phase-detail-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 600;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  cursor: pointer;
  transition: all var(--transition-fast);
  max-width: 220px;
}

.phase-detail-btn:hover {
  border-color: var(--primary);
  transform: translateY(-1px);
  box-shadow: var(--shadow-sm);
}

.phase-detail-btn.phase-applied { color: var(--status-applied-text); border-color: var(--status-applied-border); background-color: var(--status-applied-bg); }
.phase-detail-btn.phase-interview, .phase-detail-btn.phase-technical_interview { color: var(--status-interview-text); border-color: var(--status-interview-border); background-color: var(--status-interview-bg); }
.phase-detail-btn.phase-offer { color: var(--status-offer-text); border-color: var(--status-offer-border); background-color: var(--status-offer-bg); }
.phase-detail-btn.phase-rejected { color: var(--status-rejected-text); border-color: var(--status-rejected-border); background-color: var(--status-rejected-bg); }
.phase-detail-btn.phase-assessment { color: var(--status-assessment-text); border-color: var(--status-assessment-border); background-color: var(--status-assessment-bg); }

.phase-detail-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.phase-icon {
  opacity: 0.7;
  flex-shrink: 0;
}

.interview-date-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 4px;
  background-color: var(--status-applied-bg);
  color: var(--status-applied-text);
  border: 1px solid var(--status-applied-border);
  font-family: var(--font-mono);
}

.event-type-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.event-sender {
  font-size: 11px;
  color: var(--text-secondary);
  font-weight: 500;
}

.meta-item {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  font-size: 12px;
}

.btn-link {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--primary);
  font-weight: 500;
}
.btn-link:hover {
  text-decoration: underline;
}

.drawer-tabs {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 16px;
  background-color: var(--bg-sidebar);
  border-bottom: 1px solid var(--border-color);
  gap: 6px;
}

.drawer-tabs-left {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: nowrap;
}

.drawer-tabs-right {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.btn-ai-tools-menu {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm, 6px);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-main);
  cursor: pointer;
  transition: all var(--transition-fast, 0.15s ease);
}

.btn-ai-tools-menu:hover,
.btn-ai-tools-menu.active {
  border-color: var(--primary-color);
  color: var(--primary-color);
  background-color: var(--primary-light, rgba(99, 102, 241, 0.12));
}

.menu-chevron {
  transition: transform var(--transition-fast, 0.15s ease);
}

.menu-chevron.rotate-180 {
  transform: rotate(180deg);
}

.ai-dropdown-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  width: 260px;
  background-color: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 8px);
  box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.35);
  padding: 6px;
  z-index: 1050;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-menu-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 8px 10px;
  background: transparent;
  border: none;
  border-radius: var(--radius-xs, 4px);
  cursor: pointer;
  transition: all var(--transition-fast, 0.15s ease);
  text-align: left;
}

.ai-menu-item:hover {
  background-color: var(--bg-card-hover, var(--bg-surface));
}

.ai-item-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ai-item-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-main);
}

.tab-item {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 10px 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
  border-bottom: 2px solid transparent;
  transition: all var(--transition-fast);
  flex-shrink: 0;
  min-height: 48px;
}

.tab-item:hover {
  color: var(--text-main);
}

.tab-item.active {
  color: var(--primary);
  border-bottom-color: var(--primary);
}

.drawer-body {
  padding: 24px;
  flex: 1;
  overflow-y: auto;
}

.timeline-tab-content {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.timeline-action-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
  gap: 12px;
}

.timeline-action-btns {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.timeline-header-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.timeline-header-title {
  font-family: var(--font-heading);
  font-weight: 600;
  font-size: 14px;
  color: var(--text-main);
}

.timeline-count-chip {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: var(--radius-full);
  background-color: var(--bg-elevated);
  color: var(--text-secondary);
  border: 1px solid var(--border-subtle);
}

.timeline-stream {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.timeline-stream::before {
  content: '';
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 6px;
  width: 2px;
  background-color: var(--border-subtle);
}

.timeline-item {
  position: relative;
  display: flex;
  gap: 16px;
}

.timeline-bullet {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background-color: var(--primary);
  border: 3px solid var(--bg-surface);
  z-index: 2;
  margin-top: 4px;
}

.timeline-card {
  flex: 1;
  padding: 10px 14px;
  border-radius: var(--radius-md);
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
}

.event-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.event-header-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.btn-staging-event {
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: var(--radius-xs);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all var(--transition-fast);
  opacity: 0.5;
}

.timeline-card:hover .btn-staging-event,
.btn-staging-event:hover {
  opacity: 1;
}

.btn-staging-event:hover {
  color: var(--primary);
  background-color: var(--primary-subtle);
}

.btn-delete-event {
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: var(--radius-xs);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all var(--transition-fast);
  opacity: 0.5;
}

.timeline-card:hover .btn-delete-event,
.btn-delete-event:hover {
  opacity: 1;
}

.btn-delete-event:hover {
  color: var(--danger);
  background-color: var(--danger-subtle);
}

.event-date {
  font-size: 11px;
  color: var(--text-muted);
  font-family: var(--font-mono);
}

.event-subject {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
  margin-bottom: 4px;
}

.event-summary {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.4;
}

.event-action-required {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background-color: var(--status-interview-bg);
  color: var(--status-interview-text);
  font-size: 12px;
  font-weight: 500;
}

.spec-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.spec-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px;
  background-color: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.spec-card.is-editing {
  border-color: var(--primary);
  background-color: var(--bg-elevated);
}

.spec-icon {
  color: var(--primary);
  margin-top: 2px;
  flex-shrink: 0;
}

.spec-card-body {
  flex: 1;
  min-width: 0;
}

.spec-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 3px;
}

.btn-card-edit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  opacity: 0.6;
  transition: all var(--transition-fast);
}

.spec-card:hover .btn-card-edit {
  opacity: 1;
  color: var(--primary);
  background: var(--bg-hover);
}

.btn-card-edit:hover {
  color: var(--primary-hover);
  background: var(--bg-hover);
}

.spec-inline-edit-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 4px;
}

.salary-edit-inputs,
.location-edit-inputs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.salary-dash {
  font-size: 13px;
  color: var(--text-muted);
  font-weight: 500;
}

.spec-edit-input {
  flex: 1;
  min-width: 80px;
  padding: 4px 8px;
  font-size: 12px;
  height: 28px;
  background: var(--bg-main);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  color: var(--text-main);
}

.spec-edit-select {
  padding: 4px 6px;
  font-size: 12px;
  height: 28px;
  background: var(--bg-main);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  color: var(--text-main);
  min-width: 100px;
}

.spec-edit-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.spec-label {
  font-size: 11px;
  color: var(--text-muted);
  text-transform: uppercase;
  font-weight: 600;
}

.spec-val {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-main);
  word-break: break-word;
}

.skills-box {
  margin-bottom: 16px;
}

.skills-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
}

.skills-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.skill-tag {
  padding: 3px 8px;
  border-radius: var(--radius-sm);
  background-color: var(--bg-elevated);
  border: 1px solid var(--border-subtle);
  font-size: 12px;
  color: var(--text-main);
}

.job-description-raw {
  white-space: pre-wrap;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
  background-color: var(--bg-card);
  padding: 16px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
}

.panel-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.panel-header-title {
  font-family: var(--font-heading);
  font-weight: var(--font-heading-weight);
  font-size: 14px;
  color: var(--text-main);
}

.drawer-task-form {
  padding: 14px;
  background-color: var(--bg-elevated);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.form-input-sm {
  padding: 6px 10px;
}

.form-select-sm {
  padding: 6px 26px 6px 10px;
}

.form-input-sm, .form-select-sm {
  font-size: 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background-color: var(--bg-card);
  color: var(--text-main);
}

.form-actions-row {
  display: flex;
  justify-content: flex-end;
}

.action-item-card {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 14px;
  background-color: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  margin-bottom: 10px;
  transition: all var(--transition-fast);
}

.action-item-card.is-completed {
  opacity: 0.6;
}

.drawer-checkbox-btn {
  background: none;
  border: none;
  cursor: pointer;
  padding: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 2px;
}

.drawer-task-info {
  flex: 1;
  min-width: 0;
}

.action-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.urgency-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: var(--radius-full);
}

.urgency-high { background: var(--status-rejected-bg); color: var(--status-rejected-text); }
.urgency-medium { background: var(--status-interview-bg); color: var(--status-interview-text); }
.urgency-low { background: var(--status-applied-bg); color: var(--status-applied-text); }

.action-status {
  font-size: 11px;
  color: var(--text-muted);
  font-weight: 500;
}

.action-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
  line-height: 1.3;
}

.action-title.completed {
  text-decoration: line-through;
  color: var(--text-muted);
}

.action-due {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-muted);
  font-family: var(--font-mono);
}

.header-actions-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.header-applied-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--text-muted);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn-icon-danger {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  background: transparent;
  border: none;
  cursor: pointer;
  color: var(--text-muted);
  transition: all var(--transition-fast);
}

.btn-icon-danger:hover {
  background-color: var(--status-rejected-bg, rgba(239, 68, 68, 0.12));
  color: var(--danger, #ef4444);
}

.btn-icon-action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  background: transparent;
  border: none;
  cursor: pointer;
  color: var(--text-muted);
  transition: all var(--transition-fast);
}

.btn-icon-action:hover:not(:disabled) {
  background-color: var(--bg-card-hover, rgba(255, 255, 255, 0.08));
  color: var(--text-main);
}

.btn-icon-action:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.job-url-editor-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 24px;
  background-color: var(--bg-elevated);
  border-bottom: 1px solid var(--border-color);
}

.job-url-input-wrap {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  background-color: var(--bg-input);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xs);
  padding: 4px 10px;
}

.job-url-input-wrap:focus-within {
  border-color: var(--primary);
}

.job-url-input {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--text-main);
  font-size: 12px;
  outline: none;
}

.job-url-editor-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* LATEST EVENT HIGHLIGHT BANNER */
.latest-event-banner {
  margin: 16px 24px 16px 24px;
  padding: 14px 16px;
  background-color: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--primary);
  border-radius: var(--radius-md);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.latest-event-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.latest-event-badge {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 700;
  color: var(--primary);
  letter-spacing: 0.5px;
}

.pulsing-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: var(--primary);
  box-shadow: 0 0 0 var(--primary-glow);
  animation: pulse-ring 2s infinite;
}

@keyframes pulse-ring {
  0% { transform: scale(0.95); box-shadow: 0 0 0 0 var(--primary-glow); }
  70% { transform: scale(1); box-shadow: 0 0 0 6px transparent; }
  100% { transform: scale(0.95); box-shadow: 0 0 0 0 transparent; }
}

.latest-event-desc {
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-main);
}

.latest-action-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background-color: var(--status-rejected-bg);
  color: var(--status-rejected-text);
  font-size: 11px;
  font-weight: 600;
  width: fit-content;
  margin-top: 4px;
}

/* INNER MODALS */
.inner-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 500;
  background-color: var(--bg-backdrop);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.inner-modal-box {
  width: 100%;
  max-width: 440px;
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-xl);
  overflow: hidden;
}

.inner-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color);
}

.inner-modal-title {
  font-family: var(--font-heading);
  font-weight: var(--font-heading-weight);
  font-size: 15px;
  color: var(--text-main);
  display: flex;
  align-items: center;
  gap: 8px;
}

.inner-modal-body {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.inner-modal-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 20px;
  background-color: var(--bg-sidebar);
  border-top: 1px solid var(--border-color);
}

.salary-input-row {
  display: flex;
  gap: 8px;
}

.currency-select {
  width: 120px;
}

.modal-warn-text {
  font-size: 14px;
  line-height: 1.5;
  color: var(--text-main);
  margin-bottom: 8px;
}

/* Decoupled Transitions */
.drawer-backdrop-enter-active {
  transition: opacity 0.2s ease-out;
}
.drawer-backdrop-leave-active {
  transition: opacity 0.15s ease-in;
}
.drawer-backdrop-enter-from,
.drawer-backdrop-leave-to {
  opacity: 0;
}

.drawer-slide-enter-active {
  transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}
.drawer-slide-leave-active {
  transition: transform 0.18s cubic-bezier(0.4, 0, 1, 1);
}
.drawer-slide-enter-from,
.drawer-slide-leave-to {
  transform: translateX(100%);
}

.form-group-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-row-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
  box-sizing: border-box;
}

.form-row-2 .form-group {
  min-width: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}

/* Offer & Rejection Boxes */
.offer-form-box {
  background-color: var(--status-offer-bg);
  border: 1px solid var(--status-offer-border);
  border-radius: var(--radius-md);
  padding: 14px;
}

.rejection-form-box {
  background-color: var(--status-rejected-bg);
  border: 1px solid var(--status-rejected-border);
  border-radius: var(--radius-md);
  padding: 14px;
}

.stage-info-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background-color: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.4;
}

.stage-info-banner .info-icon {
  color: var(--success);
  flex-shrink: 0;
}

.stage-section-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.stage-section-icon {
  width: 30px;
  height: 30px;
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.stage-section-icon.offer-icon {
  background-color: var(--status-offer-bg);
  color: var(--status-offer-text);
}

.stage-section-icon.rejection-icon {
  background-color: var(--status-rejected-bg);
  color: var(--status-rejected-text);
}

.stage-section-text {
  display: flex;
  flex-direction: column;
}

.stage-section-title {
  font-family: var(--font-heading);
  font-weight: var(--font-heading-weight);
  font-size: 13px;
  color: var(--text-main);
}

.stage-section-sub {
  font-size: 11px;
  color: var(--text-muted);
}

.salary-input-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.currency-prefix-box {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  background-color: var(--bg-elevated);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  flex-shrink: 0;
}

.salary-input {
  flex: 1;
}

.currency-select {
  width: 130px;
  flex-shrink: 0;
}

.quick-reasons-chips {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  margin-top: 4px;
}

.chips-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
}

.reason-chip-btn {
  padding: 3px 7px;
  font-size: 11px;
  font-weight: 500;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-color);
  background-color: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.reason-chip-btn:hover {
  border-color: var(--status-rejected-border);
  color: var(--text-main);
}

.reason-chip-btn.active {
  background-color: var(--status-rejected-bg);
  color: var(--status-rejected-text);
  border-color: var(--status-rejected-border);
  font-weight: 600;
}

.event-notes-card {
  margin-top: 8px;
  padding: 8px 12px;
  background-color: var(--bg-surface);
  border-left: 3px solid var(--primary);
  border-radius: var(--radius-sm);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.event-notes-card .notes-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  font-size: 10px;
  font-weight: 700;
  color: var(--text-secondary);
  text-transform: uppercase;
}

.notes-header-left {
  display: flex;
  align-items: center;
  gap: 5px;
}

.btn-edit-note {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  opacity: 0.65;
  transition: all var(--transition-fast);
}

.event-notes-card:hover .btn-edit-note,
.btn-edit-note:hover {
  opacity: 1;
  color: var(--primary);
  background-color: var(--primary-subtle);
}

.note-inline-editor {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 4px;
}

.note-edit-textarea {
  width: 100%;
  padding: 6px 8px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-main);
  background-color: var(--bg-input);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xs);
  resize: vertical;
  outline: none;
}

.note-edit-textarea:focus {
  border-color: var(--primary);
}

.note-edit-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.event-notes-card .notes-body {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-main);
  white-space: normal;
  word-break: break-word;
}

.event-notes-card .notes-body :deep(p) {
  margin: 0 0 0.45rem;
}

.event-notes-card .notes-body :deep(p:last-child) {
  margin-bottom: 0;
}

.event-notes-card .notes-body :deep(h1),
.event-notes-card .notes-body :deep(h2),
.event-notes-card .notes-body :deep(h3),
.event-notes-card .notes-body :deep(h4) {
  font-family: var(--font-heading);
  font-weight: 600;
  color: var(--text-main);
  line-height: 1.3;
  margin: 0.65rem 0 0.3rem;
}

.event-notes-card .notes-body :deep(h1:first-child),
.event-notes-card .notes-body :deep(h2:first-child),
.event-notes-card .notes-body :deep(h3:first-child),
.event-notes-card .notes-body :deep(h4:first-child) {
  margin-top: 0;
}

.event-notes-card .notes-body :deep(h1) {
  font-size: 14px;
  border-bottom: 1px solid var(--border-subtle);
  padding-bottom: 0.2rem;
}

.event-notes-card .notes-body :deep(h2) {
  font-size: 13px;
  border-bottom: 1px solid var(--border-subtle);
  padding-bottom: 0.15rem;
}

.event-notes-card .notes-body :deep(h3) {
  font-size: 12.5px;
}

.event-notes-card .notes-body :deep(h4) {
  font-size: 12px;
}

.event-notes-card .notes-body :deep(ul),
.event-notes-card .notes-body :deep(ol) {
  margin: 0.25rem 0 0.45rem;
  padding-left: 1.25rem;
}

.event-notes-card .notes-body :deep(ul:last-child),
.event-notes-card .notes-body :deep(ol:last-child) {
  margin-bottom: 0;
}

.event-notes-card .notes-body :deep(ul) {
  list-style-type: disc;
}

.event-notes-card .notes-body :deep(ol) {
  list-style-type: decimal;
}

.event-notes-card .notes-body :deep(li) {
  margin-bottom: 0.2rem;
  line-height: 1.45;
}

.event-notes-card .notes-body :deep(li:last-child) {
  margin-bottom: 0;
}

.event-notes-card .notes-body :deep(ul ul),
.event-notes-card .notes-body :deep(ol ul) {
  list-style-type: circle;
  margin-top: 0.15rem;
  margin-bottom: 0.15rem;
}

.event-notes-card .notes-body :deep(ol ol),
.event-notes-card .notes-body :deep(ul ol) {
  list-style-type: lower-alpha;
  margin-top: 0.15rem;
  margin-bottom: 0.15rem;
}

.event-notes-card .notes-body :deep(input[type='checkbox']) {
  margin-right: 4px;
  vertical-align: middle;
}

.event-notes-card .notes-body :deep(strong) {
  font-weight: 600;
  color: var(--text-main);
}

.event-notes-card .notes-body :deep(em) {
  font-style: italic;
}

.event-notes-card .notes-body :deep(code) {
  font-family: var(--font-mono);
  font-size: 0.88em;
  padding: 0.1em 0.35em;
  border-radius: var(--radius-xs);
  background-color: var(--bg-card-hover);
  border: 1px solid var(--border-color);
  color: var(--primary);
}

.event-notes-card .notes-body :deep(pre) {
  margin: 0.45rem 0;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background-color: var(--bg-input);
  border: 1px solid var(--border-color);
  overflow-x: auto;
}

.event-notes-card .notes-body :deep(pre:last-child) {
  margin-bottom: 0;
}

.event-notes-card .notes-body :deep(pre code) {
  background: transparent;
  border: none;
  padding: 0;
  color: var(--text-main);
  font-size: 11px;
  line-height: 1.45;
  white-space: pre;
}

.event-notes-card .notes-body :deep(blockquote) {
  border-left: 2px solid var(--primary);
  padding-left: 8px;
  margin: 0.45rem 0;
  color: var(--text-secondary);
  font-style: italic;
}

.event-notes-card .notes-body :deep(blockquote p) {
  margin-bottom: 0.25rem;
}

.event-notes-card .notes-body :deep(blockquote p:last-child) {
  margin-bottom: 0;
}

.event-notes-card .notes-body :deep(a) {
  color: var(--primary);
  text-decoration: underline;
  text-underline-offset: 2px;
  transition: color var(--transition-fast);
}

.event-notes-card .notes-body :deep(a:hover) {
  color: var(--primary-hover);
}

.event-notes-card .notes-body :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 0.45rem 0;
  font-size: 11.5px;
}

.event-notes-card .notes-body :deep(th),
.event-notes-card .notes-body :deep(td) {
  padding: 4px 8px;
  border: 1px solid var(--border-color);
  text-align: left;
}

.event-notes-card .notes-body :deep(th) {
  background-color: var(--bg-surface-hover);
  font-weight: 600;
  color: var(--text-main);
}

.event-notes-card .notes-body :deep(tr:nth-child(even) td) {
  background-color: var(--bg-card-hover);
}

.event-notes-card .notes-body :deep(hr) {
  border: none;
  border-top: 1px solid var(--border-color);
  margin: 0.6rem 0;
}

.notes-form-group {
  margin-top: 4px;
}

.notes-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.notes-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.notes-char-count {
  font-size: 11px;
  color: var(--text-muted);
  font-family: var(--font-mono);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* Interview Guide Tab Styles */
.guide-ready-indicator {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: var(--primary);
  box-shadow: 0 0 6px var(--primary-glow);
}

.guide-tab-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.guide-preview-card {
  background-color: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.guide-preview-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-color);
  flex-wrap: wrap;
  gap: 10px;
}

.guide-meta-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.guide-lang-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background-color: var(--primary-subtle);
  color: var(--primary);
  font-size: 11px;
  font-weight: 600;
}

.guide-meta-time {
  font-size: 12px;
  color: var(--text-muted);
}

.guide-meta-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.drawer-guide-content {
  max-height: 480px;
  overflow-y: auto;
  padding-right: 8px;
  scrollbar-gutter: stable;
}

.guide-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 24px;
  text-align: center;
  background-color: var(--bg-card);
  border: 1px dashed var(--border-color);
  border-radius: var(--radius-md);
  gap: 12px;
}

.guide-empty-icon {
  width: 56px;
  height: 56px;
  border-radius: var(--radius-md);
  background-color: var(--primary-subtle);
  border: 1px solid var(--primary-glow);
  display: flex;
  align-items: center;
  justify-content: center;
}

.guide-empty-title {
  font-family: var(--font-heading);
  font-size: 16px;
  color: var(--text-main);
  margin: 0;
}

.guide-empty-desc {
  font-size: 13px;
  color: var(--text-secondary);
  max-width: 380px;
  line-height: 1.5;
  margin: 0 0 8px 0;
}

/* Drawer Guide Styles */
.state-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 380px;
  gap: 16px;
  text-align: center;
  padding: 24px;
}
.generating-state {
  max-width: 520px;
  margin: 0 auto;
}
.pulse-glow-ring {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background-color: var(--primary-subtle);
  border: 2px solid var(--primary-glow);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 0 24px var(--primary-glow);
}
.generating-title {
  font-family: var(--font-heading);
  font-size: 20px;
  color: var(--text-main);
  margin: 0;
}
.generating-desc {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.5;
  margin: 0;
}
.generating-steps {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
}
.gen-step {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  font-size: 13px;
  color: var(--text-secondary);
}
.gen-step.complete {
  color: var(--text-success);
  border-color: var(--status-offer-border);
}
.gen-step.active {
  color: var(--primary);
  border-color: var(--primary-glow);
  font-weight: 500;
}
.config-panel {
  max-width: 100%;
}
.config-card {
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 20px;
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.config-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.config-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-main);
}
.config-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}

.company-research-card {
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.research-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.research-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.research-card-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
}

.research-toggle-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
  margin-left: 8px;
}

.research-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn-refresh-research,
.btn-toggle-expand {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  border-radius: 6px;
  cursor: pointer;
  transition: all var(--transition-fast, 0.15s ease);
}

.btn-refresh-research:hover,
.btn-toggle-expand:hover {
  background: var(--bg-surface-hover);
  border-color: var(--primary);
  color: var(--primary);
}

.btn-refresh-research:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.research-card-body {
  border-top: 1px solid var(--border-color);
  padding-top: 12px;
}

.research-fields-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.research-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.research-sources {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.source-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--primary);
  text-decoration: none;
  background: var(--primary-subtle);
  border: 1px solid var(--border-color);
  padding: 2px 8px;
  border-radius: 4px;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.source-link:hover {
  text-decoration: underline;
}

.research-empty-state {
  padding: 8px 0;
}
.sections-picker-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sections-picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.btn-text-link {
  font-size: 12px;
  color: var(--primary);
  background: transparent;
  border: none;
  cursor: pointer;
  padding: 0;
}
.btn-text-link:hover {
  text-decoration: underline;
}
.sections-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 10px;
}
.section-checkbox-card {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background-color: var(--bg-card);
  border: 1px solid var(--border-color);
  cursor: pointer;
  transition: all var(--transition-fast);
  user-select: none;
}
.section-checkbox-card:hover {
  border-color: var(--border-focus);
}
.section-checkbox-card.active {
  border-color: var(--primary);
  background-color: var(--primary-subtle);
}
.checkbox-indicator {
  width: 18px;
  height: 18px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background-color: var(--bg-surface);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--primary);
  flex-shrink: 0;
  margin-top: 2px;
}
.section-checkbox-card.active .checkbox-indicator {
  border-color: var(--primary);
  background-color: var(--primary);
  color: #fff;
}
.section-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sec-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
}
.config-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 6px;
}
.btn-generate {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 20px;
  font-weight: 600;
}


.spec-container {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.spec-block {
  padding: 16px;
  background-color: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.spec-block-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-heading);
  font-size: 13px;
  font-weight: 700;
  color: var(--text-main);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.spec-block-text {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
  margin: 0;
}

.why-hiring-box {
  background-color: var(--bg-surface);
  border-left: 3px solid var(--primary);
}

.build-box {
  background-color: var(--bg-surface);
  border-left: 3px solid var(--primary);
}

.spec-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0;
  margin: 0;
  list-style: none;
}

.spec-list-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.bullet-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: var(--primary);
  margin-top: 7px;
  flex-shrink: 0;
}

.toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  font-size: 12px;
}

.raw-description-box {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
  background-color: var(--bg-card);
  padding: 16px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
}

.job-structured-spec {
  display: flex;
  flex-direction: column;
  gap: 20px;
  background-color: var(--bg-card);
  padding: 20px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
}

.job-spec-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.job-spec-header {
  font-family: var(--font-heading);
  font-size: 14px;
  font-weight: 700;
  color: var(--text-main);
  margin: 0;
  border-bottom: 1px solid var(--border-subtle);
  padding-bottom: 4px;
}

.job-spec-body {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.job-spec-body :deep(strong) {
  color: var(--text-main);
  font-weight: 600;
}

.job-spec-body :deep(em) {
  font-style: italic;
}

.job-spec-body :deep(.jd-list) {
  margin: 6px 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.job-spec-body :deep(.jd-list li) {
  list-style-type: disc;
}

/* MATCH PILL BUTTON IN STATUS BAR */
.match-pill-btn {
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: var(--radius-full);
  background-color: var(--primary-subtle);
  border: 1px solid var(--primary-glow);
  color: var(--primary);
  font-weight: 600;
  font-size: 12px;
  transition: all 0.2s ease;
}

.match-pill-btn:hover {
  background-color: var(--primary);
  color: #ffffff;
}

.match-pill-btn:hover .text-primary {
  color: #ffffff !important;
}

/* JOB SPEC INTAKE CARD */
.spec-intake-card {
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  box-shadow: var(--shadow-sm);
}

.spec-intake-header {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.spec-intake-icon-wrap {
  width: 48px;
  height: 48px;
  border-radius: var(--radius-md);
  background-color: var(--primary-subtle);
  border: 1px solid var(--primary-glow);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.spec-intake-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.spec-intake-title {
  font-family: var(--font-heading);
  font-size: 16px;
  font-weight: 700;
  color: var(--text-main);
  margin: 0;
}

.spec-intake-desc {
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
  margin: 0;
}

.spec-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.spec-form-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 4px;
}

/* RE-ANALYZE SPEC SECTION */
.spec-reanalyze-section {
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px dashed var(--border-color);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.reanalyze-trigger-btn {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background-color: var(--bg-surface);
  font-size: 12px;
  font-weight: 500;
  transition: all 0.15s ease;
}

.reanalyze-trigger-btn:hover {
  background-color: var(--bg-card);
  color: var(--primary);
  border-color: var(--primary);
}

.reanalyze-form-card {
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.reanalyze-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--border-subtle);
  padding-bottom: 8px;
}

.reanalyze-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
}

.reanalyze-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
}

/* TIMELINE EMAIL ACTION BUTTON */
.event-email-action-row {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-start;
}

.btn-timeline-email {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  font-size: 11px;
  font-weight: 600;
  color: var(--primary);
  background-color: var(--primary-subtle);
  border: 1px solid var(--primary-subtle);
  border-radius: var(--radius-xs);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.btn-timeline-email:hover {
  background-color: var(--primary);
  color: #ffffff;
  border-color: var(--primary);
}

.btn-timeline-staging {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  background-color: var(--bg-elevated);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xs);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.btn-timeline-staging:hover {
  background-color: var(--bg-hover);
  color: var(--primary);
  border-color: var(--primary-subtle);
}

.btn-ext-icon {
  opacity: 0.7;
}

/* EMAIL VIEWER MODAL DIALOG */
.email-viewer-modal-backdrop {
  position: fixed;
  inset: 0;
  background-color: rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  z-index: 999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.email-viewer-modal-box {
  background-color: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-xl);
  width: 100%;
  max-width: 720px;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.email-viewer-modal-header {
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-color);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  background-color: var(--bg-card);
}

.email-viewer-header-meta {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  flex: 1;
  min-width: 0;
}

.email-viewer-icon-wrap {
  width: 36px;
  height: 36px;
  border-radius: var(--radius-sm);
  background-color: var(--primary-subtle);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.email-viewer-titles {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.email-viewer-subject {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-main);
  margin: 0;
  word-break: break-word;
}

.email-viewer-sub-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  flex-wrap: wrap;
}

.email-viewer-addr {
  color: var(--text-muted);
  font-weight: normal;
}

.email-meta-dot {
  color: var(--text-muted);
}

.email-viewer-header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.email-view-toggle {
  display: flex;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xs);
  overflow: hidden;
}

.btn-toggle-view {
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
  background-color: var(--bg-surface);
  border: none;
  color: var(--text-muted);
  cursor: pointer;
}

.btn-toggle-view.active {
  background-color: var(--primary);
  color: #ffffff;
}

.btn-modal-close {
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  padding: 8px;
  min-width: 44px;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-xs);
}

.btn-modal-close:hover {
  background-color: var(--bg-card-hover);
  color: var(--text-main);
}

.email-viewer-modal-body {
  flex: 1;
  overflow-y: auto;
  padding: 20px 24px;
  font-size: 13px;
  line-height: 1.6;
}

.email-html-render {
  font-family: inherit;
  color: var(--text-main);
  line-height: 1.6;
  word-break: break-word;
}

.email-html-render :deep(a),
:deep(.email-rendered-link) {
  color: var(--primary);
  text-decoration: underline;
  text-underline-offset: 2px;
  font-weight: 500;
  transition: color var(--transition-fast);
}

.email-html-render :deep(a:hover),
:deep(.email-rendered-link:hover) {
  color: var(--primary-hover, #6366f1);
  text-decoration: underline;
}

.email-html-render :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: var(--radius-xs);
}

.raw-code-block {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  white-space: pre-wrap;
  color: var(--text-secondary);
}

.email-viewer-modal-footer {
  padding: 12px 20px;
  border-top: 1px solid var(--border-color);
  background-color: var(--bg-card);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.email-viewer-footer-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.email-source-chip {
  font-size: 11px;
  color: var(--text-muted);
  background-color: var(--bg-surface);
  padding: 2px 6px;
  border-radius: var(--radius-xs);
  border: 1px solid var(--border-color);
}

/* EVENT DETAILS MODAL STYLING */
.event-details-formatted-wrap {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.event-detail-summary-card {
  background-color: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.summary-card-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-muted);
}

.summary-card-text {
  font-size: 13px;
  color: var(--text-main);
  line-height: 1.5;
}

.event-detail-notes-card {
  background-color: var(--primary-subtle);
  border: 1px solid var(--primary-subtle);
  border-radius: var(--radius-md);
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.notes-card-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary);
}

.notes-card-text {
  font-size: 13px;
  color: var(--text-main);
  line-height: 1.5;
  white-space: pre-wrap;
}

.event-detail-props-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
}

.event-prop-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background-color: var(--bg-card);
  border: 1px solid var(--border-color);
  padding: 4px 10px;
  border-radius: var(--radius-xs);
  font-size: 12px;
}

.prop-chip-name {
  text-transform: capitalize;
  color: var(--text-muted);
  font-weight: 600;
}

.prop-chip-val {
  color: var(--text-main);
}

/* Mobile Responsive Adjustments for Application Detail Drawer */
@media (max-width: 767px) {
  .drawer-panel {
    width: 100vw;
    max-width: 100vw;
    height: 100vh;
    height: 100dvh;
    border-left: none;
    border-radius: 0;
  }

  .drawer-header {
    padding: 16px;
    position: sticky;
    top: 0;
    z-index: 10;
    background-color: var(--bg-surface);
  }

  .drawer-tabs {
    padding: 0 16px;
    position: sticky;
    top: 73px;
    z-index: 9;
  }

  .status-bar {
    padding: 12px 16px;
  }

  .drawer-body {
    padding: 16px;
  }

  .form-row-2 {
    grid-template-columns: 1fr;
  }

  .btn-icon-danger, .btn-icon-action, .btn-close {
    min-width: 48px;
    min-height: 48px;
  }

  .tab-item {
    min-height: 48px;
    padding: 12px 14px;
  }

  .inner-modal-box {
    max-width: 100vw;
    margin: 0 8px;
  }
}

.guide-aggregate-progress-wrap {
  width: 100%;
  max-width: 460px;
  margin-top: 1rem;
}

.progress-bar-track {
  width: 100%;
  height: 8px;
  background: var(--bg-surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xs);
  overflow: hidden;
}

.progress-bar-fill {
  height: 100%;
  background: var(--primary);
  border-radius: var(--radius-xs);
  transition: width 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}
</style>
