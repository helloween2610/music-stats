let a = ["A", "Artist — Album", "3:00"]
let b = ["B", "Artist — Album", "4:00"]
let c = ["C", "Artist — Album", "5:00"]
func check(_ before: [[String]], _ after: [[String]], _ expected: Bool) {
 precondition(CatalogQueueTailEvidence.confirmsAppend(before: before, after: after, title: "C", subtitle: "Artist — Album") == expected)
}
check([], [c], true)
check([a,b], [a,b,c], true)
check([a,b], [c,a,b], false)
check([a,b], [a,c,b], false)
check([a,b], [a,b,c,c], false)
check([a,b], [b,c], false)
check([a,b], [a,b], false)
check([a,b], [a,b,["C","Different — Album","5:00"]], false)
check([a,b], [a,b,["C"]], false)
precondition(CatalogQueueTailEvidence.isExactRow(identifier:"Music.shelfItem.AlbumTrackLockup[id=track-lockup-1710401215-1710401471,parentId=track-list-1710401215]",storeID:"1710401471"))
precondition(!CatalogQueueTailEvidence.isExactRow(identifier:"track-lockup-1710401471-999,",storeID:"1710401471"))
precondition(!CatalogQueueTailEvidence.isExactRow(identifier:"track-lockup-1-17104014710,",storeID:"1710401471"))
precondition(!CatalogQueueTailEvidence.isExactRow(identifier:"track-lockup-1-123,",storeID:""))
print("13 catalogue queue evidence checks passed")

precondition(CatalogQueueTailEvidence.confirmsInsertion(before: [a,b], after: [c,a,b], index: 0, title: "C", subtitle: "Artist — Album"))
precondition(CatalogQueueTailEvidence.confirmsInsertion(before: [a,b], after: [a,c,b], index: 1, title: "C", subtitle: "Artist — Album"))
precondition(!CatalogQueueTailEvidence.confirmsInsertion(before: [a,b], after: [a,b,c], index: 0, title: "C", subtitle: "Artist — Album"))
precondition(!CatalogQueueTailEvidence.confirmsInsertion(before: [a,b], after: [c,b,a], index: 0, title: "C", subtitle: "Artist — Album"))
precondition(!CatalogQueueTailEvidence.confirmsInsertion(before: [a,b], after: [a,c,b,c], index: 1, title: "C", subtitle: "Artist — Album"))
