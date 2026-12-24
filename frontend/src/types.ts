export type RoleName = 'admin' | 'moderator' | 'qa_checker';

export interface UserRole {
  id: number;
  user_id: number;
  term_id: number | null;
  role: RoleName;
}

export interface User {
  id: number;
  username: string;
  selected_term_id: number | null;
  selected_term?: Term | null;
  roles: UserRole[];
  isAdmin: boolean;
}

export interface Term {
  id: number;
  code: string;
  name: string;
  kind: 'donem' | 'staj';
  sort_order: number;
  exam_start_date?: string;
  exam_end_date?: string;
}

export interface Course {
  id: number;
  term_id: number;
  name: string;
  color: string;
  sort_order: number;
}

export type TopicStatus = 'not_started' | 'studying' | 'needs_review' | 'completed';

export interface TopicListItem {
  id: number;
  course_id: number;
  week_number: number;
  day_of_week: number;
  schedule_order: number;
  lecture_hours: number;
  lesson_date?: string;
  start_time?: string;
  end_time?: string;
  requires_qr?: number;
  title: string;
  is_high_yield: number;
  updated_at: string;
  progress_status: TopicStatus;
  canonical_topic_id?: number;
  sibling_topic_ids?: number[];
}

export interface TopicDetail extends TopicListItem {
  summary: string;
  super_summary: string;
  oral_summary: string;
  oral_super_summary: string;
  high_yield_traps: string;
  course_name: string;
  course_color: string;
  term_id: number;
  term_name: string;
  term_kind?: 'donem' | 'staj';
  abbreviations?: Record<string, string>;
}

export interface ExtraNote {
  id: number;
  topic_id: number;
  category: 'hoca_ipucu' | 'kaynak' | 'kodlama' | 'ek_not';
  content: string;
  author_label: string;
  upvotes: number;
  is_pinned: number;
  created_at: string;
}

export interface AudioRecording {
  id: number;
  topic_id: number;
  title: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  status: 'uploaded' | 'processing' | 'completed' | 'failed';
  transcript: string;
  auto_summary: string;
  uploader_label: string;
  created_at: string;
}

export interface Deck {
  id: number;
  term_id: number;
  course_id: number | null;
  topic_id: number | null;
  name: string;
  description: string;
  term_name: string;
  total_cards: number;
  verified_count: number;
  unverified_count: number;
  disputed_count: number;
  due_count: number;
}

export interface Flashcard {
  id: number;
  deck_id: number;
  topic_id: number | null;
  front: string;
  back: string;
  explanation: string;
  source_type: 'cikmis' | 'ders' | 'sozlu';
  exam_year: number | null;
  exam_period?: string;
  similar_to_period?: string;
  is_high_yield: number;
  answer_status: 'unverified' | 'verified' | 'disputed';
  verified_by_username?: string | null;
  verification_note: string;
  deck_name?: string;
  term_id?: number;
  topic_title?: string | null;
  ease_factor?: number;
  interval_days?: number;
  repetitions?: number;
  due_at?: string | null;
}

export interface OralQuestion {
  id: number;
  term_id: number;
  course_id: number | null;
  topic_id: number | null;
  prompt: string;
  follow_up: string;
  expected_points: string[];
  model_answer: string;
  difficulty: 'kolay' | 'orta' | 'zor';
  examiner_surname?: string;
  is_high_yield: number;
  term_name: string;
  course_name: string | null;
  topic_title: string | null;
  ease_factor?: number;
  interval_days?: number;
  repetitions?: number;
  due_at?: string | null;
}

export interface Proposal {
  id: number;
  target_type: string;
  target_id: number | null;
  term_id: number;
  term_name: string;
  payload_json: string;
  reason: string;
  proposer_label: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewer_username: string | null;
  review_note: string;
  created_at: string;
}

export interface ExamSession {
  id: number;
  term_id: number;
  term_name: string;
  title: string;
  exam_date: string;
  question_count: number;
}

export interface CollectedQuestion {
  id: number;
  session_id: number;
  topic_id: number | null;
  topic_title: string | null;
  stem: string;
  options: string[];
  answer_hint: string;
  contributor_label: string;
  status: 'raw' | 'merged' | 'promoted';
  promoted_flashcard_id: number | null;
  created_at: string;
}

export interface FeatureRequest {
  id: number;
  title: string;
  description: string;
  category: string;
  status: 'onerildi' | 'inceleniyor' | 'planlandi' | 'yapildi' | 'reddedildi';
  author_label: string;
  votes_count: number;
  created_at: string;
}

export interface SharedTopicNote {
  user_id: number;
  username: string;
  text_note: string;
  strokes_json: string;
  canvas_height: number;
  share_title: string;
  shared_at: string;
  updated_at: string;
}

export interface MistakeItem {
  id: number | string;
  item_type: 'flashcard' | 'oral';
  item_id: number;
  wrong_count: number;
  reason_note: string;
  resolved: number;
  last_wrong_at: string;
  prompt: string;
  answer: string;
  explanation?: string;
  topic_id?: number | null;
  topic_title?: string | null;
  course_name?: string | null;
  deck_name?: string | null;
}

export interface StudyPlaylist {
  id: number;
  title: string;
  description: string;
  is_shared: number;
  share_code: string;
  item_count?: number;
  created_at: string;
  updated_at?: string;
  author_username?: string;
}

export interface StudyPlaylistItem {
  row_id: number;
  item_type: 'topic' | 'flashcard' | 'oral';
  item_id: number;
  sort_order: number;
  added_at: string;
  title: string;
  course_name?: string | null;
  topic_id?: number | null;
  topic_title?: string | null;
  answer?: string | null;
  explanation?: string | null;
}

export interface StudyPlaylistDetail {
  playlist: StudyPlaylist;
  items: StudyPlaylistItem[];
}

export interface UserBackupPayload {
  version: number;
  exported_at: string;
  username: string;
  personal_notes: Array<{
    topic_id: number;
    topic_title?: string;
    text_note: string;
    strokes_json: string;
    canvas_height: number;
    updated_at?: string;
  }>;
  topic_progress: Array<{ topic_id: number; status: TopicStatus }>;
  bookmarks: Array<{ item_type: 'topic' | 'flashcard' | 'oral'; item_id: number }>;
  mistakes: Array<{
    item_type: 'flashcard' | 'oral';
    item_id: number;
    wrong_count: number;
    reason_note: string;
    resolved: number;
  }>;
  flashcard_reviews: Array<{
    flashcard_id: number;
    ease_factor: number;
    interval_days: number;
    repetitions: number;
    due_at: string;
  }>;
  oral_reviews: Array<{
    oral_question_id: number;
    ease_factor: number;
    interval_days: number;
    repetitions: number;
    due_at: string;
  }>;
  study_activity_daily?: Array<{
    activity_date: string;
    cards_reviewed: number;
    oral_reviewed: number;
    study_minutes: number;
  }>;
}
