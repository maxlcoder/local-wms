package main

import (
 "bytes"
 "crypto/rand"
 "encoding/base64"
 "image"
 "image/color"
 "image/draw"
 "image/png"
 "math/big"
)

var digitPixels = [...]string{
 "01110100011001110101110011000101110", "00100011000010000100001000010001110",
 "01110100010000100010001000100011111", "11110000010000101110000010000111110",
 "00010001100101010010111110001000010", "11111100001000011110000010000111110",
 "01110100001000011110100011000101110", "11111000010001000100010000100001000",
 "01110100011000101110100011000101110", "01110100011000101111000010000101110",
}

func randomNumber(max int64) int {
 value, err := rand.Int(rand.Reader,big.NewInt(max))
 if err!=nil { panic(err) }
 return int(value.Int64())
}

func makeCaptcha() (string,string,error) {
 picture:=image.NewRGBA(image.Rect(0,0,168,56))
 draw.Draw(picture,picture.Bounds(),image.NewUniform(color.RGBA{249,244,246,255}),image.Point{},draw.Src)
 noise:=color.RGBA{180,148,166,255}
 for i:=0; i<720; i++ { picture.Set(randomNumber(168),randomNumber(56),noise) }
 answer:=make([]byte,6)
 for i:=range answer {
  digit:=randomNumber(10)
  answer[i]=byte('0'+digit)
  x,y:=8+i*26+randomNumber(5),9+randomNumber(10)
  ink:=image.NewUniform(color.RGBA{uint8(30+randomNumber(75)),25,uint8(50+randomNumber(75)),255})
  for pixel, active:=range digitPixels[digit] {
   if active!='1' { continue }
   left,top:=x+(pixel%5)*4,y+(pixel/5)*4
   draw.Draw(picture,image.Rect(left,top,left+4,top+4),ink,image.Point{},draw.Src)
  }
 }
 var buffer bytes.Buffer
 if err:=png.Encode(&buffer,picture); err!=nil { return "","",err }
 return string(answer),"data:image/png;base64,"+base64.StdEncoding.EncodeToString(buffer.Bytes()),nil
}
