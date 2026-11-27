package bridge

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func makeTestIconPNG(t *testing.T, size int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, size, size))
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			img.SetRGBA(x, y, color.RGBA{R: 59, G: 91, B: 219, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("테스트 PNG 생성 실패: %v", err)
	}
	return buf.Bytes()
}

func TestRenderTrayBadgeIcon(t *testing.T) {
	base := makeTestIconPNG(t, 64)

	same := RenderTrayBadgeIcon(base, 0)
	if !bytes.Equal(same, base) {
		t.Fatalf("알림 0건일 때는 원본 아이콘을 그대로 반환해야 합니다")
	}

	for _, cnt := range []int{1, 5, 12} {
		rendered := RenderTrayBadgeIcon(base, cnt)
		if bytes.Equal(rendered, base) {
			t.Fatalf("알림 %d건일 때 배지가 합성되지 않았습니다", cnt)
		}
		img, err := png.Decode(bytes.NewReader(rendered))
		if err != nil {
			t.Fatalf("배지 합성 PNG 디코딩 실패(%d건): %v", cnt, err)
		}
		// 우측 상단 배지 영역에 빨간 픽셀이 존재해야 함
		hasRed := false
		for y := 0; y < 32; y++ {
			for x := 32; x < 64; x++ {
				r, g, b, _ := img.At(x, y).RGBA()
				if r>>8 > 200 && g>>8 < 80 && b>>8 < 80 {
					hasRed = true
					break
				}
			}
		}
		if !hasRed {
			t.Fatalf("알림 %d건 합성 아이콘 우측 상단에 빨간 배지 픽셀이 없습니다", cnt)
		}
	}
}
