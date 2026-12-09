import { describe, expect, it } from 'vitest'
import {
  formatStudyDate,
  getMprOrientations,
  getViewportCount,
  getViewportLayout,
} from '../pacsViewer'

describe('PACS viewer layout', () => {
  it('uses a single viewport outside MPR', () => {
    expect(getViewportCount('stack', '2x2')).toBe(1)
    expect(getViewportCount('3d', '2x2')).toBe(1)
    expect(getViewportCount('cine', '1x2')).toBe(1)
  })

  it('opens two-viewport MPR with coronal then axial', () => {
    expect(getViewportCount('mpr', '1x2')).toBe(2)
    expect(getMprOrientations('1x2', 'sagittal')).toEqual(['coronal', 'axial'])
  })

  it('maps four-viewport MPR to the diagnostic planes', () => {
    expect(getMprOrientations('2x2', 'sagittal')).toEqual([
      'coronal',
      'axial',
      'sagittal',
      'axial',
    ])
  })

  it('respects the selected orientation in single-viewport MPR', () => {
    expect(getMprOrientations('1x1', 'sagittal')).toEqual(['sagittal'])
  })

  it('returns a safe fallback layout', () => {
    expect(getViewportLayout('invalid' as '1x1').value).toBe('1x1')
  })

  it('formats DICOM study dates', () => {
    expect(formatStudyDate('20261128')).toBe('2026-11-28')
    expect(formatStudyDate('2026-11-28')).toBe('2026-11-28')
    expect(formatStudyDate(null)).toBe('-')
    expect(formatStudyDate('unknown')).toBe('unknown')
  })
})
