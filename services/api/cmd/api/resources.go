package main

import (
 "github.com/gin-gonic/gin"
)

type Product struct {
 ID string `json:"id"`
 CatalogEdit
}

func products(state State) []Product {
 result := []Product{}
 indexes := map[string]int{}
 for _, sku := range state.Products {
  if sku.Archived { continue }
  index, found := indexes[sku.ProductID]
  if !found {
   index = len(result)
   indexes[sku.ProductID]=index
   result=append(result,Product{sku.ProductID,CatalogEdit{Code:sku.Code,Name:sku.Name,Category:sku.Category,Image:sku.ProductImage}})
  }
  edit := &result[index].CatalogEdit
  edit.SKUs=append(edit.SKUs,sku)
  edit.Previous=append(edit.Previous,sku.ID)
 }
 return result
}

func missing(c *gin.Context) bool {
 c.JSON(404,gin.H{"error":"资源不存在"})
 return false
}

func readResource(c *gin.Context, state State) {
 id:=c.Param("id")
 switch resourcePath(c) {
 case "/api/inventory":
  grants,_:=c.Get("warehouseGrants")
  permissions,_:=grants.(map[string]spaceGrant)
  respondInventory(c,200,state,permissions)
 case "/api/categories": c.JSON(200,state.Categories)
 case "/api/units": c.JSON(200,state.Units)
 case "/api/warehouses": c.JSON(200,state.Warehouses)
 case "/api/products": c.JSON(200,products(state))
 case "/api/products/:id","/api/products/:id/skus":
  for _, p:=range products(state) {
   if p.ID!=id { continue }
   if resourcePath(c)=="/api/products/:id" { c.JSON(200,p) } else { c.JSON(200,p.SKUs) }
   return
  }
  missing(c)
 case "/api/skus/:id":
  for _, p:=range state.Products { if p.ID==id && !p.Archived { c.JSON(200,p); return } }
  missing(c)
 default:
  for _, w:=range state.Warehouses {
   if w.ID!=id { continue }
   switch resourcePath(c) {
   case "/api/warehouses/:id/stock": c.JSON(200,gin.H{"stock":w.Stock,"damaged":w.Damaged})
   case "/api/warehouses/:id/movements": c.JSON(200,w.Events)
   default: c.JSON(200,w)
   }
   return
  }
  missing(c)
 }
}

func bindResource(c *gin.Context, target any) bool {
 if c.ShouldBindJSON(target)!=nil {
  c.JSON(400,gin.H{"error":"请求数据无效"})
  return false
 }
 return true
}

func writeResource(c *gin.Context,state *State) bool {
 path:=resourcePath(c)
 switch path {
 case "/api/warehouses/:id/products/:product","/api/warehouses/:id/products/:product/imports","/api/warehouses/:id/products/:product/exports","/api/warehouses/:id/products/:product/skus","/api/warehouses/:id/products/:product/skus/:sku":
  return writeSync(c,state)
 case "/api/products","/api/products/:id","/api/products/:id/skus","/api/skus/:id":
  return writeProduct(c,state)
 }
 var cmd Command
 if c.Request.Method!="PUT" {
  var body struct {
   Name string
   Type string
   Parent string
   SKU string
   Sale string
   Note string
   Qty *int
   DamagedQty *int
   ExpectedDamaged *int
   Expected *int
   Damaged bool
  }
  if !bindResource(c,&body) { return false }
  cmd=Command{Name:body.Name, Type:body.Type, Parent:body.Parent, SKU:body.SKU, Sale:body.Sale,Note:body.Note,Expected:body.Expected,DamagedQty:body.DamagedQty,ExpectedDamaged:body.ExpectedDamaged,Damaged:body.Damaged}
  if body.Qty!=nil { cmd.Qty=*body.Qty } else if path=="/api/warehouses/:id/counts" { c.JSON(400,gin.H{"error":"缺少实盘数"});return false }
 }
 switch path {
 case "/api/categories": cmd.Kind="category"
 case "/api/units": cmd.Kind="unit"
 case "/api/warehouses": cmd.Kind="warehouse"
 case "/api/warehouses/:id/skus/:sku": cmd.Kind="attach";cmd.SKU=c.Param("sku")
 case "/api/warehouses/:id/receipts": cmd.Kind="receipt"
 case "/api/warehouses/:id/sales": cmd.Kind="sale"
 case "/api/warehouses/:id/returns": cmd.Kind="return"
 case "/api/warehouses/:id/recoveries": cmd.Kind="recovery"
 case "/api/warehouses/:id/counts": cmd.Kind="count"
 default: return missing(c)
 }
 cmd.Warehouse=c.Param("id")
 cmd.ActorAccountID=c.GetString("account")
 if err:=apply(state,cmd);err!=nil { c.JSON(400,gin.H{"error":err.Error()});return false }
 return true
}

func writeProduct(c *gin.Context,state *State) bool {
 var warehouse *Warehouse
 var input struct {
  CatalogEdit
  Warehouse string `json:"warehouse"`
 }
 path,id:=resourcePath(c),c.Param("id")
 var edit CatalogEdit
 if path=="/api/products" || (path=="/api/products/:id" && c.Request.Method=="PUT") {
  if !bindResource(c,&input) { return false }
  edit=input.CatalogEdit
  edit.Original=""
  if edit.SKUs==nil { c.JSON(400,gin.H{"error":"缺少规格列表"});return false }
 }
 if id!="" {
  found:=false
  for _, product:=range products(*state) {
   current:=product.CatalogEdit
   if path=="/api/skus/:id" {
    for i,sku:=range current.SKUs {
     if sku.ID!=id { continue }
     if c.Request.Method=="DELETE" {
      current.SKUs=append(current.SKUs[:i],current.SKUs[i+1:]...)
     } else {
      var replacement SKU
      if !bindResource(c,&replacement) { return false }
      replacement.ID=id
      current.SKUs[i]=replacement
     }
     edit=current
     found=true
     break
    }
    if !found { continue }
   } else {
    if product.ID!=id { continue }
    found=true
    switch {
    case c.Request.Method=="DELETE":
     edit=current
     edit.SKUs=nil
    case c.Request.Method=="POST":
     var body struct { SKU; Warehouse string `json:"warehouse"` }
     if !bindResource(c,&body) { return false }
     input.Warehouse=body.Warehouse
     body.SKU.ID=""
     edit=current
     edit.SKUs=append(edit.SKUs,body.SKU)
    default:
     if edit.Previous==nil { edit.Previous=current.Previous }
    }
   }
   edit.Original=current.Code
   break
  }
  if !found { return missing(c) }
 }
 for i:=range state.Warehouses {
  if state.Warehouses[i].ID==input.Warehouse { warehouse=&state.Warehouses[i]; break }
 }
 if input.Warehouse!="" && warehouse==nil { return missing(c) }
 if err:=state.editCatalog(warehouse,edit);err!=nil { c.JSON(400,gin.H{"error":err.Error()});return false }
 return true
}
