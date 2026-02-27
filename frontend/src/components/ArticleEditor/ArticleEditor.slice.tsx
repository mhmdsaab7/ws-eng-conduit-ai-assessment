import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { ArticleForEditor } from '../../types/article';
import * as R from 'ramda';
import { GenericErrors } from '../../types/error';

export interface EditorState {
  article: ArticleForEditor;
  tag: string;
  coAuthorsText: string; // BASIC input (comma-separated emails)
  selectedCoAuthorIds: number[]; // ADVANCED multi-select
  locked: boolean; // disable editor when locked by someone else
  submitting: boolean;
  errors: GenericErrors;
  loading: boolean;
}

const initialState: EditorState = {
  article: { title: '', body: '', tagList: [], description: '' },
  tag: '',
  coAuthorsText: '',
  selectedCoAuthorIds: [],
  locked: false,
  submitting: false,
  errors: {},
  loading: true,
};

const slice = createSlice({
  name: 'editor',
  initialState,
  reducers: {
    initializeEditor: () => initialState,
    updateField: (
      state,
      {
        payload: { name, value },
      }: PayloadAction<{ name: keyof EditorState['article'] | 'tag' | 'coAuthorsText'; value: string }>,
    ) => {
      if (name === 'tag') {
        state.tag = value;
        return;
      }
      if (name === 'coAuthorsText') {
        state.coAuthorsText = value;
        return;
      }
      if (name !== 'tagList') {
        // Assign primitive field of article
        // @ts-expect-error dynamic key assignment
        state.article[name] = value;
      }
    },
    updateErrors: (state, { payload: errors }: PayloadAction<GenericErrors>) => {
      state.errors = errors;
      state.submitting = false;
    },
    startSubmitting: (state) => {
      state.submitting = true;
    },
    addTag: (state) => {
      if (state.tag.length > 0) {
        state.article.tagList.push(state.tag);
        state.tag = '';
      }
    },
    removeTag: (state, { payload: index }: PayloadAction<number>) => {
      state.article.tagList = R.remove(index, 1, state.article.tagList);
    },
    loadArticle: (state, { payload: article }: PayloadAction<ArticleForEditor>) => {
      state.article = article;
      state.loading = false;
    },
    setSelectedCoAuthorIds: (state, { payload: ids }: PayloadAction<number[]>) => {
      state.selectedCoAuthorIds = ids;
    },
    setLocked: (state, { payload }: PayloadAction<boolean>) => {
      state.locked = payload;
    },
    setCoAuthorsText: (state, { payload }: PayloadAction<string>) => {
      state.coAuthorsText = payload;
    },
  },
});

export const {
  initializeEditor,
  updateField,
  startSubmitting,
  addTag,
  removeTag,
  updateErrors,
  loadArticle,
  setSelectedCoAuthorIds,
  setLocked,
  setCoAuthorsText,
} = slice.actions;

export default slice.reducer;
