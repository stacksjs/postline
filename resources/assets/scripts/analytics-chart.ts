import type { Point } from './lib/analytics'
import Chart from '@stacksjs/charts'

export function drawPublishingChart(canvas: HTMLCanvasElement, series: Point[], datasetLabel: string): Chart {
  const colors = getComputedStyle(canvas)
  const token = (name: string) => colors.getPropertyValue(name).trim()
  const ink = token('--ink')
  const body = token('--body')
  const line = token('--line')
  const info = token('--info')

  return new Chart(canvas, {
    type: 'line',
    data: {
      labels: series.map(point => point.label),
      datasets: [{
        label: datasetLabel,
        data: series.map(point => point.value),
        borderColor: info,
        backgroundColor: token('--info-soft'),
        borderWidth: 2,
        pointRadius: series.length <= 30 ? 2 : 0,
        fill: true,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      scales: {
        x: { grid: { display: false }, ticks: { color: body, font: { size: 12 }, maxTicksLimit: 6 } },
        y: { beginAtZero: true, grid: { color: line }, ticks: { color: body, font: { size: 12 }, precision: 0 } },
      },
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: token('--panel'), titleColor: ink, bodyColor: body, borderColor: line, borderWidth: 1 },
      },
    },
  })
}
