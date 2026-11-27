package bridge

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
)

// 5x7 비트맵 폰트 (0~9, '+') — 트레이 아이콘 우측 상단 빨간 알림 배지 숫자 렌더링용
var badgeDigits5x7 = map[rune][7]string{
	'0': {"01110", "10001", "10011", "10101", "11001", "10001", "01110"},
	'1': {"00100", "01100", "00100", "00100", "00100", "00100", "01110"},
	'2': {"01110", "10001", "00001", "00110", "01000", "10000", "11111"},
	'3': {"11110", "00001", "00001", "01110", "00001", "00001", "11110"},
	'4': {"00010", "00110", "01010", "10010", "11111", "00010", "00010"},
	'5': {"11111", "10000", "11110", "00001", "00001", "10001", "01110"},
	'6': {"01110", "10000", "11110", "10001", "10001", "10001", "01110"},
	'7': {"11111", "00001", "00010", "00100", "01000", "01000", "01000"},
	'8': {"01110", "10001", "10001", "01110", "10001", "10001", "01110"},
	'9': {"01110", "10001", "10001", "01111", "00001", "00001", "01110"},
	'+': {"00000", "00100", "00100", "11111", "00100", "00100", "00000"},
}

// RenderTrayBadgeIcon은 기본 트레이 PNG 아이콘 우측 상단에 미확인 알림 개수 빨간 배지를 합성합니다.
// count <= 0이면 원본 바이트를 그대로 반환합니다.
func RenderTrayBadgeIcon(basePNG []byte, count int) []byte {
	if count <= 0 || len(basePNG) == 0 {
		return basePNG
	}
	src, err := png.Decode(bytes.NewReader(basePNG))
	if err != nil {
		return basePNG
	}
	bounds := src.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	if w < 16 || h < 16 {
		return basePNG
	}

	canvas := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(canvas, canvas.Bounds(), src, bounds.Min, draw.Src)

	// 우측 상단 원형 빨간 배지 (아이콘 크기의 약 52% 지름으로 작은 트레이에서도 시인성 확보)
	radius := max(6, int(float64(min(w, h))*0.27))
	cx := w - radius - 1
	cy := radius + 1
	borderR := radius + max(1, radius/6)

	badgeRed := color.RGBA{R: 224, G: 49, B: 49, A: 255}
	badgeWhite := color.RGBA{R: 255, G: 255, B: 255, A: 255}

	for y := cy - borderR; y <= cy+borderR; y++ {
		if y < 0 || y >= h {
			continue
		}
		for x := cx - borderR; x <= cx+borderR; x++ {
			if x < 0 || x >= w {
				continue
			}
			dx, dy := x-cx, y-cy
			dist2 := dx*dx + dy*dy
			if dist2 <= radius*radius {
				canvas.SetRGBA(x, y, badgeRed)
			} else if dist2 <= borderR*borderR {
				canvas.SetRGBA(x, y, badgeWhite)
			}
		}
	}

	// 배지 중앙에 숫자(1~9 또는 9+) 렌더링
	label := "9+"
	if count < 10 {
		label = string(rune('0' + count))
	}
	runes := []rune(label)
	scale := max(1, (radius*2)/11)
	if len(runes) == 2 {
		scale = max(1, (radius*2)/14)
	}
	glyphW := 5 * scale
	glyphH := 7 * scale
	gap := max(1, scale)
	totalW := len(runes)*glyphW + (len(runes)-1)*gap
	startX := cx - totalW/2
	startY := cy - glyphH/2

	for idx, ch := range runes {
		grid, ok := badgeDigits5x7[ch]
		if !ok {
			continue
		}
		ox := startX + idx*(glyphW+gap)
		for rowIdx, rowBits := range grid {
			for colIdx, bit := range rowBits {
				if bit != '1' {
					continue
				}
				for sy := 0; sy < scale; sy++ {
					for sx := 0; sx < scale; sx++ {
						px, py := ox+colIdx*scale+sx, startY+rowIdx*scale+sy
						if px >= 0 && px < w && py >= 0 && py < h {
							canvas.SetRGBA(px, py, badgeWhite)
						}
					}
				}
			}
		}
	}

	var out bytes.Buffer
	if err := png.Encode(&out, canvas); err != nil {
		return basePNG
	}
	return out.Bytes()
}
